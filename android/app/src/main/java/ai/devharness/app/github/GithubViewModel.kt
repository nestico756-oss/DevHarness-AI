package ai.devharness.app.github

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import ai.devharness.app.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.flow.collect
import java.security.MessageDigest
import java.security.SecureRandom
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URLEncoder
import java.net.URL

class GithubViewModel(application: Application) : AndroidViewModel(application) {
    private val baseUrl = BuildConfig.BACKEND_URL

    private val _account = MutableStateFlow<GithubAccount?>(null)
    val account = _account.asStateFlow()

    private val _repositories = MutableStateFlow<List<GithubRepository>>(emptyList())
    val repositories = _repositories.asStateFlow()

    private val _projects = MutableStateFlow<List<Project>>(emptyList())
    val projects = _projects.asStateFlow()

    private val _files = MutableStateFlow<List<FileEntry>>(emptyList())
    val files = _files.asStateFlow()

    private val _fileContent = MutableStateFlow<String?>(null)
    val fileContent = _fileContent.asStateFlow()

    private val _branches = MutableStateFlow<List<String>>(emptyList())
    val branches = _branches.asStateFlow()

    private val _commits = MutableStateFlow<List<GitCommit>>(emptyList())
    val commits = _commits.asStateFlow()

    private val _diff = MutableStateFlow<String?>(null)
    val diff = _diff.asStateFlow()

    private val _error = MutableStateFlow<String?>(null)
    val error = _error.asStateFlow()

    private val _loading = MutableStateFlow(false)
    val loading = _loading.asStateFlow()

    var selectedProjectId: String? = null
        private set

    init {
        viewModelScope.launch {
            GithubSessionStore.session.collect { session ->
                if (session != null) {
                    refreshAccount()
                    refreshRepositories()
                    refreshProjects()
                } else {
                    _account.value = null
                    _repositories.value = emptyList()
                    _projects.value = emptyList()
                }
            }
        }
        viewModelScope.launch {
            GithubSessionStore.error.collect { message ->
                _error.value = message
            }
        }
    }

    fun authorizationUrl(): String {
        val random = ByteArray(32).also(SecureRandom()::nextBytes)
        val verifier = Base64.encodeToString(
            random,
            Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP,
        )
        val challenge = Base64.encodeToString(
            MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray(Charsets.US_ASCII)),
            Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP,
        )
        GithubSessionStore.pendingCodeVerifier = verifier
        val redirect = URLEncoder.encode("devharness://oauth/callback", Charsets.UTF_8.name())
        return "$baseUrl/api/v1/auth/github/start?redirect_uri=$redirect" +
            "&code_challenge=$challenge&code_challenge_method=S256"
    }

    fun clearError() {
        _error.value = null
    }

    fun setError(message: String) {
        _error.value = message
    }

    fun disconnect() {
        val token = GithubSessionStore.session.value?.token ?: return
        viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) {
                    request("/api/v1/auth/github/logout", "POST", token)
                }
            } catch (exception: Exception) {
                _error.value = exception.message
            } finally {
                GithubSessionStore.setSession(null)
            }
        }
    }

    fun refreshAccount() {
        val token = GithubSessionStore.session.value?.token ?: return
        viewModelScope.launch {
            _loading.value = true
            try {
                val result = withContext(Dispatchers.IO) {
                    request("/api/v1/github/account", "GET", token)
                }
                val json = JSONObject(result)
                _account.value = GithubAccount(
                    json.optString("login"),
                    json.optString("name").ifBlank { null },
                    json.optString("avatarUrl").ifBlank { null },
                )
            } catch (exception: Exception) {
                _error.value = exception.message
            } finally {
                _loading.value = false
            }
        }
    }

    fun refreshRepositories(query: String = "") {
        val token = GithubSessionStore.session.value?.token ?: return
        viewModelScope.launch {
            _loading.value = true
            try {
                val result = withContext(Dispatchers.IO) {
                    request("/api/v1/github/repos?per_page=100", "GET", token)
                }
                val array = JSONArray(result)
                val all = (0 until array.length()).map { index ->
                    val item = array.getJSONObject(index)
                    GithubRepository(
                        item.optLong("id"),
                        item.optString("name"),
                        item.optJSONObject("owner")?.optString("login")
                            ?: item.optString("owner"),
                        item.optString("description").ifBlank { null },
                        item.optString("defaultBranch"),
                        item.optBoolean("private"),
                    )
                }
                val needle = query.trim().lowercase()
                _repositories.value = if (needle.isBlank()) all else all.filter {
                    it.name.lowercase().contains(needle)
                        || it.owner.lowercase().contains(needle)
                        || it.description?.lowercase()?.contains(needle) == true
                }
            } catch (exception: Exception) {
                _error.value = exception.message
            } finally {
                _loading.value = false
            }
        }
    }

    fun createProject(repository: GithubRepository) {
        val token = GithubSessionStore.session.value?.token ?: return
        viewModelScope.launch {
            _loading.value = true
            try {
                val body = JSONObject()
                    .put("owner", repository.owner)
                    .put("repository", repository.name)
                    .toString()
                val result = withContext(Dispatchers.IO) {
                    request("/api/v1/projects", "POST", token, body)
                }
                val json = JSONObject(result)
                selectedProjectId = json.optString("id")
                refreshProjects()
            } catch (exception: Exception) {
                _error.value = exception.message
            } finally {
                _loading.value = false
            }
        }
    }

    fun refreshProjects() {
        val token = GithubSessionStore.session.value?.token ?: return
        viewModelScope.launch {
            try {
                val result = withContext(Dispatchers.IO) {
                    request("/api/v1/projects", "GET", token)
                }
                val array = JSONArray(result)
                _projects.value = (0 until array.length()).map { index ->
                    val item = array.getJSONObject(index)
                    Project(
                        item.optString("id"),
                        item.optString("owner"),
                        item.optString("repository"),
                        item.optString("defaultBranch"),
                        item.optBoolean("private"),
                        item.optString("syncStatus"),
                    )
                }
            } catch (exception: Exception) {
                _error.value = exception.message
            }
        }
    }

    fun selectProject(project: Project) {
        selectedProjectId = project.id
        refreshFiles(project.id)
    }

    fun refreshFiles(projectId: String, directory: String = ".") {
        val token = GithubSessionStore.session.value?.token ?: return
        viewModelScope.launch {
            try {
                val encoded = URLEncoder.encode(directory, Charsets.UTF_8.name())
                val result = withContext(Dispatchers.IO) {
                    request("/api/v1/projects/$projectId/files/tree?path=$encoded", "GET", token)
                }
                val array = JSONArray(result)
                _files.value = (0 until array.length()).map { index ->
                    val item = array.getJSONObject(index)
                    FileEntry(
                        item.optString("name"),
                        item.optString("path"),
                        item.optString("type"),
                        item.optLong("size"),
                    )
                }
            } catch (exception: Exception) {
                _error.value = exception.message
            }
        }
    }

    fun openFile(projectId: String, path: String) {
        val token = GithubSessionStore.session.value?.token ?: return
        viewModelScope.launch {
            try {
                val encoded = URLEncoder.encode(path, Charsets.UTF_8.name())
                val result = withContext(Dispatchers.IO) {
                    request("/api/v1/projects/$projectId/files/content?path=$encoded", "GET", token)
                }
                val json = JSONObject(result)
                _fileContent.value = if (json.optBoolean("binary")) {
                    "[Archivo binario — ${json.optLong("size")} bytes]"
                } else {
                    json.optString("content")
                }
            } catch (exception: Exception) {
                _error.value = exception.message
            }
        }
    }

    fun refreshGit(projectId: String) {
            val token = GithubSessionStore.session.value?.token ?: return
            viewModelScope.launch {
                try {
                    val branchesResult = withContext(Dispatchers.IO) {
                        request("/api/v1/projects/$projectId/git/branches", "GET", token)
                    }
                    val branchJson = JSONObject(branchesResult)
                    val branchArray = branchJson.optJSONArray("branches") ?: JSONArray()
                    _branches.value = (0 until branchArray.length()).map { branchArray.optString(it) }

                    val commitsResult = withContext(Dispatchers.IO) {
                        request("/api/v1/projects/$projectId/git/commits?limit=30", "GET", token)
                    }
                    val commitArray = JSONArray(commitsResult)
                    _commits.value = (0 until commitArray.length()).map { index ->
                        val item = commitArray.getJSONObject(index)
                        GitCommit(
                            item.optString("sha"),
                            item.optString("author"),
                            item.optString("date"),
                            item.optString("message"),
                        )
                }
                } catch (exception: Exception) {
                    _error.value = exception.message
            }
        }
        }

    fun loadDiff(projectId: String, base: String, head: String) {
            val token = GithubSessionStore.session.value?.token ?: return
            viewModelScope.launch {
                try {
                    val encodedBase = URLEncoder.encode(base, Charsets.UTF_8.name())
                    val encodedHead = URLEncoder.encode(head, Charsets.UTF_8.name())
                    val result = withContext(Dispatchers.IO) {
                        request(
                            "/api/v1/projects/$projectId/git/diff?base=$encodedBase&head=$encodedHead",
                            "GET",
                            token,
                        )
                    }
                    _diff.value = JSONObject(result).optString("diff")
                } catch (exception: Exception) {
                    _error.value = exception.message
                }
            }
        }
    }

    private fun request(
        path: String,
        method: String,
        token: String,
        body: String? = null,
    ): String {
        val backendUrl = URL(baseUrl)
        require(backendUrl.protocol == "https") { "Backend URL must use HTTPS" }
        val connection = URL(baseUrl + path).openConnection() as HttpURLConnection
        connection.requestMethod = method
        connection.connectTimeout = 15_000
        connection.readTimeout = 30_000
        connection.setRequestProperty("Authorization", "Bearer $token")
        connection.setRequestProperty("Accept", "application/json")
        if (body != null) connection.setRequestProperty("Content-Type", "application/json")
        if (body != null) {
            connection.doOutput = true
            connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
        }
        val code = connection.responseCode
        val stream = if (code in 200..299) connection.inputStream else connection.errorStream
        val text = stream?.bufferedReader()?.use { it.readText() } ?: ""
        connection.disconnect()
        if (code !in 200..299) {
            val message = try {
                JSONObject(text).optString("message").ifBlank { JSONObject(text).optString("error") }
            } catch (_: Exception) {
                "HTTP $code"
            }
            throw IllegalStateException(message.ifBlank { "HTTP $code" })
        }
        return text
    }
}
