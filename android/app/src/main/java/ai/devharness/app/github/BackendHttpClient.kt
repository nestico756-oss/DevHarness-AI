package ai.devharness.app.github

import ai.devharness.app.BuildConfig
import java.net.HttpURLConnection
import java.net.URL

class BackendHttpException(
    val status: Int,
    val error: String?,
    override val message: String,
) : IllegalStateException(message)

class BackendHttpClient(
    private val baseUrl: String = BuildConfig.BACKEND_URL,
) {
    init {
        val url = URL(baseUrl)
        require(
            url.protocol == "https"
                && url.host.isNotBlank()
                && url.userInfo == null
                && url.query == null
                && url.ref == null
                && (url.path.isBlank() || url.path == "/"),
        ) { "Backend URL must use HTTPS and an origin-only URL" }
    }

    fun get(path: String, token: String? = null): String =
        request(path, "GET", token, null)

    fun post(path: String, token: String? = null, body: String? = null): String =
        request(path, "POST", token, body)

    fun exchangeOAuthCode(code: String, codeVerifier: String): String =
        post(
            "/api/v1/auth/github/exchange",
            body = org.json.JSONObject()
                .put("code", code)
                .put("codeVerifier", codeVerifier)
                .toString(),
        )

    private fun request(
        path: String,
        method: String,
        token: String?,
        body: String?,
    ): String {
        val normalizedBase = baseUrl.trimEnd('/')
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
}
