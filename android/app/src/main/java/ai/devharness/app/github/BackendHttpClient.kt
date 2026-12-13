package ai.devharness.app.github

import ai.devharness.app.BuildConfig
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.net.URLEncoder
import java.nio.charset.StandardCharsets

class BackendHttpException(
    val status: Int,
    val error: String?,
    override val message: String,
) : IllegalStateException(message)

class BackendConfigurationException(
    override val message: String,
) : IllegalStateException(message)

interface GithubBackend {
    fun get(path: String, token: String? = null): String
    fun post(path: String, token: String? = null, body: String? = null): String
    fun exchangeOAuthCode(code: String, codeVerifier: String): String
    fun configurationError(): String?
    fun authorizationStartUrl(codeChallenge: String): String
}

class BackendHttpClient(
    private val baseUrl: String = BuildConfig.BACKEND_URL,
) : GithubBackend {
    override fun configurationError(): String? {
        val candidate = baseUrl.trim()
        if (candidate.isEmpty()) {
            return "El backend de GitHub no está configurado. Define devharnessBackendUrl para esta compilación."
        }
        val url = runCatching { URI(candidate) }.getOrNull()
        if (
            url == null
            || !url.scheme.equals("https", ignoreCase = true)
            || url.host.isNullOrBlank()
            || url.rawUserInfo != null
            || url.rawQuery != null
            || url.rawFragment != null
            || (url.rawPath.isNotBlank() && url.rawPath != "/")
            || (url.port != -1 && url.port !in 1..65535)
        ) {
            return "La URL del backend no es válida. Usa un origen HTTPS sin rutas ni credenciales."
        }
        return null
    }

    override fun get(path: String, token: String?): String =
        request(path, "GET", token, null)

    override fun post(path: String, token: String?, body: String?): String =
        request(path, "POST", token, body)

    override fun exchangeOAuthCode(code: String, codeVerifier: String): String =
        post(
            "/api/v1/auth/github/exchange",
            body = org.json.JSONObject()
                .put("code", code)
                .put("codeVerifier", codeVerifier)
                .toString(),
        )

    override fun authorizationStartUrl(codeChallenge: String): String {
        val base = requireConfiguredBaseUrl()
        val redirect = URLEncoder.encode("devharness://oauth/callback", StandardCharsets.UTF_8.name())
        return "$base/api/v1/auth/github/start?redirect_uri=$redirect" +
            "&code_challenge=$codeChallenge&code_challenge_method=S256"
    }

    private fun request(
        path: String,
        method: String,
        token: String?,
        body: String?,
    ): String {
        val normalizedBase = requireConfiguredBaseUrl()
        val connection = URL(normalizedBase + path).openConnection() as HttpURLConnection
        connection.requestMethod = method
        connection.connectTimeout = 15_000
        connection.readTimeout = 30_000
        connection.setRequestProperty("Accept", "application/json")
        if (token != null) {
            connection.setRequestProperty("Authorization", "Bearer $token")
        }
        if (body != null) {
            connection.setRequestProperty("Content-Type", "application/json")
            connection.doOutput = true
            connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
        }

        val status = connection.responseCode
        val stream = if (status in 200..299) connection.inputStream else connection.errorStream
        val response = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
        connection.disconnect()

        if (status !in 200..299) {
            val json = runCatching { org.json.JSONObject(response) }.getOrNull()
            val error = json?.optString("error")?.ifBlank { null }
            val message = json?.optString("message")?.ifBlank {
                json.optString("error").ifBlank { "Error HTTP $status" }
            } ?: "Error HTTP $status"
            throw BackendHttpException(status, error, message)
        }
        return response
    }

    private fun requireConfiguredBaseUrl(): String {
        val error = configurationError()
        if (error != null) throw BackendConfigurationException(error)
        return baseUrl.trim().trimEnd('/')
    }
}
