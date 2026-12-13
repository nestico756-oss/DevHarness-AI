package ai.devharness.app

import android.content.Context
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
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
        val session = data.getQueryParameter("session")
        val login = data.getQueryParameter("login")
        if (!session.isNullOrBlank()) {
            getSharedPreferences("devharness", Context.MODE_PRIVATE)
                .edit()
                .putString("github_session", session)
                .putString("github_login", login)
                .apply()
        }
    }
}
