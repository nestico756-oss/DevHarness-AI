package ai.devharness.app

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import ai.devharness.app.github.GithubSession
import ai.devharness.app.github.GithubSessionStore
import ai.devharness.app.BuildConfig
import ai.devharness.app.ui.DevHarnessApp
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            DevHarnessApp()
        }
        handleOAuthCallback(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleOAuthCallback(intent)
    }

    private fun handleOAuthCallback(intent: Intent?) {
        val data = intent?.data ?: return
        if (data.scheme != "devharness" || data.host != "oauth") return
        val code = data.getQueryParameter("code")
        val state = data.getQueryParameter("state")
        if (data.getQueryParameter("error") != null) {
            GithubSessionStore.clearPendingCodeVerifier()
            GithubSessionStore.setError("GitHub authorization was denied")
            return
        }
        val verifier = GithubSessionStore.takePendingCodeVerifier()
        if (code.isNullOrBlank() || state.isNullOrBlank() || verifier == null) {
            GithubSessionStore.setError("GitHub authorization could not be completed; please retry")
            return
        }
        Thread {
            try {
                val backendUrl = URL(BuildConfig.BACKEND_URL)
                require(backendUrl.protocol == "https") { "Backend URL must use HTTPS" }
                val connection = URL("${BuildConfig.BACKEND_URL}/api/v1/auth/github/exchange")
                    .openConnection() as HttpURLConnection
                connection.requestMethod = "POST"
                connection.connectTimeout = 15_000
                connection.readTimeout = 15_000
                connection.setRequestProperty("Content-Type", "application/json")
                connection.doOutput = true
                val body = JSONObject()
                    .put("code", code)
                    .put("codeVerifier", verifier)
                    .toString()
                connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
                val responseCode = connection.responseCode
                val responseStream = if (responseCode in 200..299) {
                    connection.inputStream
                } else {
                    connection.errorStream
                }
                val response = responseStream?.bufferedReader()?.use { it.readText() }.orEmpty()
                connection.disconnect()
                if (responseCode !in 200..299) {
                    throw IllegalStateException("GitHub session exchange failed (HTTP $responseCode)")
                }
                val result = JSONObject(response)
                GithubSessionStore.setSession(
                    GithubSession(result.getString("sessionToken"), result.getString("login")),
                )
                GithubSessionStore.setError(null)
            } catch (_: Exception) {
                GithubSessionStore.setError("Could not exchange the GitHub authorization code")
            }
        }.start()
    }
}
