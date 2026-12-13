package ai.devharness.app.github

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import org.json.JSONObject
import java.net.URLEncoder

class GithubViewModel(
    private val httpClient: GithubBackend = BackendHttpClient(),
    private val injectedScope: CoroutineScope? = null,
    private val ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
    observeSession: Boolean = true,
) : ViewModel() {
    private val scope: CoroutineScope
        get() = injectedScope ?: viewModelScope

    private var allRepositories = emptyList<GithubRepository>()
    private var allProjects = emptyList<Project>()
    private var repositorySearchQuery = ""
    private var projectSearchQuery = ""
    private var repositoryRequestId = 0L
    private var projectRequestId = 0L
    private var repositoryJob: Job? = null
    private var projectJob: Job? = null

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
        if (observeSession) {
            scope.launch {
                GithubSessionStore.session.collect { session ->
                    if (session != null) {
                        refreshAccount()
                        refreshRepositories()
                        refreshProjects()
                    } else {
                        cancelRepositoryRequest()
                        cancelProjectRequest()
                        allRepositories = emptyList()
                        allProjects = emptyList()
                        _account.value = null
                        _repositories.value = emptyList()
                        _projects.value = emptyList()
                    }
                }
            }
            scope.launch {
                GithubSessionStore.error.collect { message ->
                    _error.value = message
                }
            }
        }
    }

    fun authorizationUrl(): String? {
        httpClient.configurationError()?.let { message ->
            GithubSessionStore.clearPendingCodeVerifier()
            _error.value = message
            return null
        }

        val random = ByteArray(32).also(SecureRandom()::nextBytes)
        val encoder = Base64.getUrlEncoder().withoutPadding()
        val verifier = encoder.encodeToString(random)
        val challenge = encoder.encodeToString(
            MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray(Charsets.US_ASCII)),
        )
        return try {
            httpClient.authorizationStartUrl(challenge).also {
                GithubSessionStore.pendingCodeVerifier = verifier
                _error.value = null
            }
        } catch (exception: BackendConfigurationException) {
            GithubSessionStore.clearPendingCodeVerifier()
            _error.value = exception.message
            null
        }
    }

    fun clearError() {
        _error.value = null
    }

    fun setError(message: String) {
        _error.value = message
    }

    fun disconnect() {
        val token = GithubSessionStore.session.value?.token ?: return
        scope.launch {
            try {
                withContext(ioDispatcher) {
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
        scope.launch {
            _loading.value = true
            try {
                val result = withContext(ioDispatcher) {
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

    fun refreshRepositories() {
        loadRepositories()
    }

    fun searchRepositories(query: String) {
        repositorySearchQuery = query.trim()
        if (repositorySearchQuery.isEmpty()) {
            cancelRepositoryRequest()
            _error.value = null
            _repositories.value = filterRepositories(allRepositories, repositorySearchQuery)
            return
        }
        loadRepositories()
    }

    private fun loadRepositories() {
        val token = GithubSessionStore.session.value?.token ?: return
        val requestId = ++repositoryRequestId
        repositoryJob?.cancel()
        repositoryJob = scope.launch {
            _repositoriesLoading.value = true
            _error.value = null
            try {
                val result = withContext(ioDispatcher) {
                    httpClient.get("/api/v1/github/repos?per_page=100", token)
                }
                if (requestId == repositoryRequestId) {
                    allRepositories = GithubApiParser.parseRepositories(result)
                    _repositories.value = filterRepositories(allRepositories, repositorySearchQuery)
                }
            } catch (exception: Exception) {
                if (requestId == repositoryRequestId) {
                    _error.value = describeError(exception)
                }
            } finally {
                if (requestId == repositoryRequestId) {
                    _repositoriesLoading.value = false
                }
            }
        }
    }

    private fun filterRepositories(repositories: List<GithubRepository>, query: String): List<GithubRepository> {
        val needle = query.lowercase()
        return if (needle.isBlank()) repositories else repositories.filter {
            it.name.lowercase().contains(needle)
                || it.owner.lowercase().contains(needle)
                || it.description?.lowercase()?.contains(needle) == true
        }
    }

    fun createProject(repository: GithubRepository) {
        val token = GithubSessionStore.session.value?.token ?: return
        scope.launch {
            _projectsLoading.value = true
            try {
                val body = JSONObject()
                    .put("owner", repository.owner)
                    .put("repository", repository.name)
                    .toString()
                val result = withContext(ioDispatcher) {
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
        loadProjects()
    }

    fun searchProjects(query: String) {
        projectSearchQuery = query.trim()
        if (projectSearchQuery.isEmpty()) {
            cancelProjectRequest()
            _error.value = null
            _projects.value = filterProjects(allProjects, projectSearchQuery)
            return
        }
        loadProjects()
    }

    private fun loadProjects() {
        val token = GithubSessionStore.session.value?.token ?: return
        val requestId = ++projectRequestId
        projectJob?.cancel()
        projectJob = scope.launch {
            _projectsLoading.value = true
            _error.value = null
            try {
                val result = withContext(ioDispatcher) {
                    httpClient.get("/api/v1/projects", token)
                }
                if (requestId == projectRequestId) {
                    allProjects = GithubApiParser.parseProjects(result)
                    _projects.value = filterProjects(allProjects, projectSearchQuery)
                }
            } catch (exception: Exception) {
                if (requestId == projectRequestId) {
                    _error.value = describeError(exception)
                }
            } finally {
                if (requestId == projectRequestId) {
                    _projectsLoading.value = false
                }
            }
        }
    }

    private fun filterProjects(projects: List<Project>, query: String): List<Project> {
        val needle = query.lowercase()
        return if (needle.isBlank()) projects else projects.filter {
            it.owner.lowercase().contains(needle) || it.repository.lowercase().contains(needle)
        }
    }

    fun selectProject(project: Project) {
        selectedProjectId = project.id
        refreshFiles(project.id)
    }

    fun refreshFiles(projectId: String, directory: String = ".") {
        val token = GithubSessionStore.session.value?.token ?: return
        scope.launch {
            try {
                val encoded = URLEncoder.encode(directory, Charsets.UTF_8.name())
                val result = withContext(ioDispatcher) {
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
        scope.launch {
            try {
                val encoded = URLEncoder.encode(path, Charsets.UTF_8.name())
                val result = withContext(ioDispatcher) {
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
        scope.launch {
            try {
                val branchesResult = withContext(ioDispatcher) {
                    httpClient.get("/api/v1/projects/$projectId/git/branches", token)
                }
                _branches.value = GithubApiParser.parseBranches(branchesResult).second

                val commitsResult = withContext(ioDispatcher) {
                    httpClient.get("/api/v1/projects/$projectId/git/commits?limit=30", token)
                }
                _commits.value = GithubApiParser.parseCommits(commitsResult)
            } catch (exception: Exception) {
                _error.value = describeError(exception)
            }
        }
    }

    fun loadDiff(projectId: String, base: String, head: String) {
        val token = GithubSessionStore.session.value?.token ?: return
        scope.launch {
            try {
                val encodedBase = URLEncoder.encode(base, Charsets.UTF_8.name())
                val encodedHead = URLEncoder.encode(head, Charsets.UTF_8.name())
                val result = withContext(ioDispatcher) {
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

    private fun cancelRepositoryRequest() {
        repositoryRequestId++
        repositoryJob?.cancel()
        repositoryJob = null
        _repositoriesLoading.value = false
    }

    private fun cancelProjectRequest() {
        projectRequestId++
        projectJob?.cancel()
        projectJob = null
        _projectsLoading.value = false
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
