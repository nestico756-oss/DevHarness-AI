package ai.devharness.app.github

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class GithubSessionStoreTest {
    @After
    fun resetStore() {
        GithubSessionStore.setSession(null)
        GithubSessionStore.setError(null)
        GithubSessionStore.clearPendingCodeVerifier()
    }

    @Test
    fun sessionIsHeldOnlyInMemoryAndCanBeCleared() {
        GithubSessionStore.setSession(GithubSession("opaque", "alice"))
        assertEquals("opaque", GithubSessionStore.session.value?.token)
        GithubSessionStore.setSession(null)
        assertNull(GithubSessionStore.session.value)
    }

    @Test
    fun pkceVerifierIsConsumedOnce() {
        GithubSessionStore.pendingCodeVerifier = "verifier"
        assertEquals("verifier", GithubSessionStore.takePendingCodeVerifier())
        assertNull(GithubSessionStore.takePendingCodeVerifier())
    }
}
