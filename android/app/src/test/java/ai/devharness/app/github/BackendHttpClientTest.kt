package ai.devharness.app.github

import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class BackendHttpClientTest {
    @Test
    fun rejectsInsecureBackendOrigin() {
        val exception = assertThrows(IllegalArgumentException::class.java) {
            BackendHttpClient("http://127.0.0.1:3000")
        }
        assertTrue(exception.message.orEmpty().contains("HTTPS"))
    }

    @Test
    fun rejectsBackendUrlWithCredentials() {
        assertThrows(IllegalArgumentException::class.java) {
            BackendHttpClient("https://user:password@example.com")
        }
    }

    @Test
    fun rejectsBackendUrlWithPath() {
        assertThrows(IllegalArgumentException::class.java) {
            BackendHttpClient("https://example.com/api")
        }
    }
}
