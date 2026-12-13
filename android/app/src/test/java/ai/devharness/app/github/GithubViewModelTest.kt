package ai.devharness.app.github

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

class GithubViewModelTest {
    private var testScope: CoroutineScope? = null

    @After
    fun resetSession() {
        testScope?.cancel()
        GithubSessionStore.setSession(null)
        GithubSessionStore.setError(null)
        GithubSessionStore.clearPendingCodeVerifier()
    }

    @Test
    fun oauthDoesNotStartWithoutBackendAndUsesPkceWhenConfigured() {
        val missing = createViewModel(BackendHttpClient(""))

        assertNull(missing.authorizationUrl())
        assertTrue(missing.error.value.orEmpty().contains("no está configurado"))
        assertNull(GithubSessionStore.takePendingCodeVerifier())

        GithubSessionStore.pendingCodeVerifier = "stale-verifier"
        val invalid = createViewModel(BackendHttpClient("http://api.example.test"))
        assertNull(invalid.authorizationUrl())
        assertTrue(invalid.error.value.orEmpty().contains("no es válida"))
        assertNull(GithubSessionStore.takePendingCodeVerifier())

        val configured = createViewModel(BackendHttpClient("https://api.example.test"))
        val authorizationUrl = java.net.URL(configured.authorizationUrl()!!)
        val query = authorizationUrl.query.split("&").associate {
            val (key, value) = it.split("=", limit = 2)
            key to java.net.URLDecoder.decode(value, Charsets.UTF_8.name())
        }
        val verifier = GithubSessionStore.takePendingCodeVerifier()!!
        val expectedChallenge = java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(
            java.security.MessageDigest.getInstance("SHA-256")
                .digest(verifier.toByteArray(Charsets.US_ASCII)),
        )

        assertEquals("/api/v1/auth/github/start", authorizationUrl.path)
        assertEquals("devharness://oauth/callback", query["redirect_uri"])
        assertEquals(expectedChallenge, query["code_challenge"])
        assertEquals("S256", query["code_challenge_method"])
    }

    @Test
    fun repositorySearchUsesAuthorizedEndpointAndFiltersActualBackendResults() {
        GithubSessionStore.setSession(GithubSession("session", "alice"))
        val backend = FakeGithubBackend(
            repositoryResponse = """[
                {"id":1,"name":"mobile-app","owner":{"login":"alice"},"description":"Android client","defaultBranch":"main","private":false},
                {"id":2,"name":"service","owner":{"login":"acme"},"description":"Kotlin backend","defaultBranch":"main","private":true}
            ]""",
        )
        val viewModel = createViewModel(backend)

        viewModel.searchRepositories("ANDROID")

        assertEquals(listOf("mobile-app"), viewModel.repositories.value.map { it.name })
        assertEquals(listOf("/api/v1/github/repos?per_page=100"), backend.requests)
        assertFalse(viewModel.repositoriesLoading.value)
        assertNull(viewModel.error.value)

        viewModel.searchRepositories("")

        assertEquals(listOf("mobile-app", "service"), viewModel.repositories.value.map { it.name })
        assertEquals(1, backend.requests.size)
    }

    @Test
    fun projectSearchUsesProjectsEndpointAndHandlesEmptyResults() {
        GithubSessionStore.setSession(GithubSession("session", "alice"))
        val backend = FakeGithubBackend(
            projectResponse = """[
                {"id":"p1","owner":"acme","repository":"compiler","defaultBranch":"main","private":false,"syncStatus":"ready"},
                {"id":"p2","owner":"acme","repository":"mobile","defaultBranch":"main","private":true,"syncStatus":"ready"}
            ]""",
        )
        val viewModel = createViewModel(backend)

        viewModel.searchProjects("compiler")

        assertEquals(listOf("compiler"), viewModel.projects.value.map { it.repository })
        assertEquals(listOf("/api/v1/projects"), backend.requests)

        viewModel.searchProjects("")
        assertEquals(listOf("compiler", "mobile"), viewModel.projects.value.map { it.repository })
        assertEquals(1, backend.requests.size)

        backend.projectResponse = "[]"
        viewModel.searchProjects("missing")

        assertTrue(viewModel.projects.value.isEmpty())
        assertEquals(2, backend.requests.size)
        assertFalse(viewModel.projectsLoading.value)
        assertNull(viewModel.error.value)
    }

    @Test
    fun searchCanRetryAfterConnectionError() {
        GithubSessionStore.setSession(GithubSession("session", "alice"))
        val backend = FakeGithubBackend(repositoryFailure = IOException("offline"))
        val viewModel = createViewModel(backend)

        viewModel.searchRepositories("demo")

        assertTrue(viewModel.error.value.orEmpty().contains("No se pudo conectar"))
        assertFalse(viewModel.repositoriesLoading.value)

        backend.repositoryFailure = null
        backend.repositoryResponse =
            """[{"id":7,"name":"demo","owner":{"login":"alice"},"description":null,"defaultBranch":"main","private":false}]"""
        viewModel.searchRepositories("demo")

        assertEquals(listOf("demo"), viewModel.repositories.value.map { it.name })
        assertNull(viewModel.error.value)
        assertEquals(2, backend.requests.size)
    }

    @Test
    fun olderRepositorySearchCannotReplaceTheMostRecentSearchResults() {
        GithubSessionStore.setSession(GithubSession("session", "alice"))
        val firstStarted = CountDownLatch(1)
        val releaseFirst = CountDownLatch(1)
        val firstFinished = CountDownLatch(1)
        val secondFinished = CountDownLatch(1)
        val calls = AtomicInteger()
        val backend = object : GithubBackend {
            override fun get(path: String, token: String?): String {
                return if (calls.incrementAndGet() == 1) {
                    firstStarted.countDown()
                    try {
                        check(releaseFirst.await(5, TimeUnit.SECONDS))
                        """[{"id":1,"name":"old-result","owner":{"login":"alice"},"description":null,"defaultBranch":"main","private":false}]"""
                    } finally {
                        firstFinished.countDown()
                    }
                } else {
                    secondFinished.countDown()
                    """[{"id":2,"name":"new-result","owner":{"login":"alice"},"description":null,"defaultBranch":"main","private":false}]"""
                }
            }

            override fun post(path: String, token: String?, body: String?): String =
                error("Unexpected backend request: $path")

            override fun exchangeOAuthCode(code: String, codeVerifier: String): String =
                error("Unexpected OAuth exchange")

            override fun configurationError(): String? = null

            override fun authorizationStartUrl(codeChallenge: String): String =
                "https://api.example.test/api/v1/auth/github/start?code_challenge=$codeChallenge"
        }
        val viewModel = createViewModel(backend, Dispatchers.IO)

        try {
            viewModel.searchRepositories("old")
            assertTrue(firstStarted.await(5, TimeUnit.SECONDS))
            viewModel.searchRepositories("new")
            assertTrue(secondFinished.await(5, TimeUnit.SECONDS))
            awaitCondition { viewModel.repositories.value.map { it.name } == listOf("new-result") }
            releaseFirst.countDown()
            assertTrue(firstFinished.await(5, TimeUnit.SECONDS))
            Thread.sleep(50)

            assertEquals(listOf("new-result"), viewModel.repositories.value.map { it.name })
        } finally {
            releaseFirst.countDown()
        }
    }

    private fun createViewModel(
        backend: GithubBackend,
        ioDispatcher: kotlinx.coroutines.CoroutineDispatcher = Dispatchers.Unconfined,
    ): GithubViewModel {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        testScope = scope
        return GithubViewModel(backend, scope, ioDispatcher, observeSession = false)
    }

    private fun awaitCondition(condition: () -> Boolean) {
        val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
        while (!condition() && System.nanoTime() < deadline) {
            Thread.sleep(10)
        }
        assertTrue(condition())
    }

    private class FakeGithubBackend(
        var repositoryResponse: String = "[]",
        var projectResponse: String = "[]",
        var repositoryFailure: Exception? = null,
    ) : GithubBackend {
        val requests = mutableListOf<String>()

        override fun get(path: String, token: String?): String {
            requests += path
            return when {
                path.startsWith("/api/v1/github/repos") -> {
                    repositoryFailure?.let { throw it }
                    repositoryResponse
                }
                path == "/api/v1/projects" -> projectResponse
                else -> error("Unexpected backend request: $path")
            }
        }

        override fun post(path: String, token: String?, body: String?): String =
            error("Unexpected backend request: $path")

        override fun exchangeOAuthCode(code: String, codeVerifier: String): String =
            error("Unexpected OAuth exchange")

        override fun configurationError(): String? = null

        override fun authorizationStartUrl(codeChallenge: String): String =
            "https://api.example.test/api/v1/auth/github/start?code_challenge=$codeChallenge"
    }
}
