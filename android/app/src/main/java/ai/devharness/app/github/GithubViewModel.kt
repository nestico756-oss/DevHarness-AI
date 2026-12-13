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
import java.security.MessageDigest
import java.security.SecureRandom
import android.util.Base64
import org.json.JSONObject
import java.net.URLEncoder

class GithubViewModel(application: Application) : AndroidViewModel(application) {
    private val httpClient = BackendHttpClient(BuildConfig.BACKEND_URL)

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

    private val _repositoriesLoading = MutableStateFlow(false)
    val repositoriesLoading = _repositoriesLoading.asStateFlow()

    private val _projectsLoading = MutableStateFlow(false)
    val projectsLoading = _projectsLoading.asStateFlow()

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
        return "${BuildConfig.BACKEND_URL.trimEnd('/')}/api/v1/auth/github/start?redirect_uri=$redirect" +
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
                    httpClient.post("/api/v1/auth/github/logout", token)
                }
            } catch (exception: Exception) {
                _error.value = describeError(exception)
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
                    httpClient.get("/api/v1/github/account", token)
                }
                _account.value = GithubApiParser.parseAccount(result)
            } catch (exception: Exception) {
                _error.value = describeError(exception)
            } finally {
                _loading.value = false
            }
        }
    }

    fun refreshRepositories(query: String = "") {
        val token = GithubSessionStore.session.value?.token ?: return
        viewModelScope.launch {
            _repositoriesLoading.value = true
            try {
                val result = withContext(Dispatchers.IO) {
                    httpClient.get("/api/v1/github/repos?per_page=100", token)
                }
                val all = GithubApiParser.parseRepositories(result)
                val needle = query.trim().lowercase()
                _repositories.value = if (needle.isBlank()) all else all.filter {
                    it.name.lowercase().contains(needle)
                        || it.owner.lowercase().contains(needle)
                        || it.description?.lowercase()?.contains(needle) == true
                }
            } catch (exception: Exception) {
                _error.value = describeError(exception)
            } finally {
                _repositoriesLoading.value = false
            }
        }
    }

    fun createProject(repository: GithubRepository) {
        val token = GithubSessionStore.session.value?.token ?: return
        viewModelScope.launch {
            _projectsLoading.value = true
            try {
                val body = JSONObject()
                    .put("owner", repository.owner)
                    .put("repository", repository.name)
                    .toString()
                val result = withContext(Dispatchers.IO) {
                    httpClient.post("/api/v1/projects", token, body)
                }
                val json = JSONObject(result)
                selectedProjectId = json.optString("id")
                refreshProjects()
            } catch (exception: Exception) {
                _error.value = describeError(exception)
            } finally {
                _projectsLoading.value = false
            }
        }
    }

    fun refreshProjects() {
        val token = GithubSessionStore.session.value?.token ?: return
        viewModelScope.launch {
            _projectsLoading.value = true
            try {
                val result = withContext(Dispatchers.IO) {
                    httpClient.get("/api/v1/projects", token)
                }
                _projects.value = GithubApiParser.parseProjects(result)
            } catch (exception: Exception) {
                _error.value = describeError(exception)
            } finally {
                _projectsLoading.value = false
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
                    httpClient.get("/api/v1/projects/$projectId/files/tree?path=$encoded", token)
                }
                _files.value = GithubApiParser.parseFiles(result)
            } catch (exception: Exception) {
                _error.value = describeError(exception)
            }
        }
    }

    fun openFile(projectId: String, path: String) {
        val token = GithubSessionStore.session.value?.token ?: return
        viewModelScope.launch {
            try {
                val encoded = URLEncoder.encode(path, Charsets.UTF_8.name())
                val result = withContext(Dispatchers.IO) {
                    httpClient.get("/api/v1/projects/$projectId/files/content?path=$encoded", token)
                }
                val json = JSONObject(result)
                _fileContent.value = if (json.optBoolean("binary")) {
                    "[Archivo binario — ${json.optLong("size")} bytes]"
                } else {
                    json.optString("content")
                }
            } catch (exception: Exception) {
                _error.value = describeError(exception)
            }
        }
    }

    fun refreshGit(projectId: String) {
            val token = GithubSessionStore.session.value?.token ?: return
            viewModelScope.launch {
                try {
                    val branchesResult = withContext(Dispatchers.IO) {
                        httpClient.get("/api/v1/projects/$projectId/git/branches", token)
                    }
                    _branches.value = GithubApiParser.parseBranches(branchesResult).second

                    val commitsResult = withContext(Dispatchers.IO) {
                        httpClient.get("/api/v1/projects/$projectId/git/commits?limit=30", token)
                    }
                    _commits.value = GithubApiParser.parseCommits(commitsResult)
                } catch (exception: Exception) {
                    _error.value = describeError(exception)
            }
        }

    fun loadDiff(projectId: String, base: String, head: String) {
            val token = GithubSessionStore.session.value?.token ?: return
            viewModelScope.launch {
                try {
                    val encodedBase = URLEncoder.encode(base, Charsets.UTF_8.name())
                    val encodedHead = URLEncoder.encode(head, Charsets.UTF_8.name())
                    val result = withContext(Dispatchers.IO) {
                        httpClient.get(
                            "/api/v1/projects/$projectId/git/diff?base=$encodedBase&head=$encodedHead",
                            token,
                        )
                    }
                    _diff.value = GithubApiParser.parseDiff(result)
                } catch (exception: Exception) {
                    _error.value = describeError(exception)
                }
            }
        }

    private fun describeError(exception: Exception): String {
        if (exception is BackendHttpException) {
            return when (exception.status) {
                401 -> {
                    GithubSessionStore.setSession(null)
                    "La sesión GitHub expiró. Vuelve a conectar tu cuenta."
                }
                403 -> "GitHub denegó la operación por permisos insuficientes."
                404 -> "El proyecto o recurso ya no está disponible."
                429 -> "GitHub ha limitado las solicitudes. Inténtalo nuevamente más tarde."
                413 -> "El archivo o diff supera el límite permitido."
                in 500..599 -> "El backend no pudo completar la operación. Inténtalo nuevamente."
                else -> exception.message.ifBlank { "No se pudo completar la solicitud." }
            }
        }
        return "No se pudo conectar con el backend. Comprueba la conexión y la URL configurada."
    }
}
