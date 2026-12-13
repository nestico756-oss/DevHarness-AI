package ai.devharness.app.github

import org.junit.Assert.assertThrows
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.URLDecoder

class BackendHttpClientTest {
    @Test
    fun reportsMissingBackendWithoutThrowingDuringAppCreation() {
        val client = BackendHttpClient("")

        assertTrue(client.configurationError().orEmpty().contains("no está configurado"))
        assertThrows(BackendConfigurationException::class.java) {
            client.authorizationStartUrl("A".repeat(43))
        }
    }

    @Test
    fun reportsInvalidBackendOriginsBeforeStartingOAuth() {
        val client = BackendHttpClient("http://127.0.0.1:3000")

        assertTrue(client.configurationError().orEmpty().contains("no es válida"))
        assertThrows(BackendConfigurationException::class.java) {
            client.authorizationStartUrl("A".repeat(43))
        }
    }

    @Test
    fun validBackendOriginBuildsTheExistingPkceOAuthStartUrl() {
        val client = BackendHttpClient("https://api.example.test/")

        assertNull(client.configurationError())
        val url = java.net.URL(client.authorizationStartUrl("A".repeat(43)))

        assertEquals("https://api.example.test", "${url.protocol}://${url.host}")
        assertEquals("/api/v1/auth/github/start", url.path)
        val query = url.query.split("&").associate {
            val (key, value) = it.split("=", limit = 2)
            key to URLDecoder.decode(value, Charsets.UTF_8.name())
        }
        assertEquals("devharness://oauth/callback", query["redirect_uri"])
        assertEquals("A".repeat(43), query["code_challenge"])
        assertEquals("S256", query["code_challenge_method"])
    }

    @Test
    fun rejectsCredentialsAndPathsInBackendOrigins() {
        assertTrue(BackendHttpClient("https://user:password@example.com").configurationError() != null)
        assertTrue(BackendHttpClient("https://example.com/api").configurationError() != null)
        assertTrue(BackendHttpClient("https://example.com:99999").configurationError() != null)
    }
}
