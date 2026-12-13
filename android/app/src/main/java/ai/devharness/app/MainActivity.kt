package ai.devharness.app

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import ai.devharness.app.github.GithubSessionStore
import ai.devharness.app.github.BackendHttpClient
import ai.devharness.app.github.GithubApiParser
import ai.devharness.app.BuildConfig
import ai.devharness.app.ui.DevHarnessApp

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
            GithubSessionStore.setError("La autorización de GitHub fue denegada")
            return
        }
        val verifier = GithubSessionStore.takePendingCodeVerifier()
        if (code.isNullOrBlank() || state.isNullOrBlank() || verifier == null) {
            GithubSessionStore.setError("No se pudo completar la autorización de GitHub; inténtalo de nuevo")
            return
        }
        Thread {
            try {
                val client = BackendHttpClient(BuildConfig.BACKEND_URL)
                val response = client.exchangeOAuthCode(code, verifier)
                GithubSessionStore.setSession(GithubApiParser.parseSession(response))
                GithubSessionStore.setError(null)
            } catch (_: Exception) {
                GithubSessionStore.setError("No se pudo canjear el código de autorización de GitHub")
            }
        }.start()
    }
}
