package ai.devharness.app.github

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow

data class GithubAccount(
    val login: String,
    val name: String?,
    val avatarUrl: String?,
)

data class GithubRepository(
    val id: Long,
    val name: String,
    val owner: String,
    val description: String?,
    val defaultBranch: String,
    val private: Boolean,
)

data class Project(
    val id: String,
    val owner: String,
    val repository: String,
    val defaultBranch: String,
    val private: Boolean,
    val syncStatus: String,
)

data class FileEntry(
    val name: String,
    val path: String,
    val type: String,
    val size: Long,
)

data class GitCommit(
    val sha: String,
    val author: String,
    val date: String,
    val message: String,
)

data class GithubSession(
    val token: String,
    val login: String,
)

object GithubSessionStore {
    private val _session = MutableStateFlow<GithubSession?>(null)
    val session = _session.asStateFlow()
    private val _error = MutableStateFlow<String?>(null)
    val error = _error.asStateFlow()
    @Volatile
    var pendingCodeVerifier: String? = null

    fun setSession(session: GithubSession?) {
        _session.value = session
    }

    fun clearPendingCodeVerifier() {
        pendingCodeVerifier = null
    }

    fun setError(error: String?) {
        _error.value = error
    }

    fun takePendingCodeVerifier(): String? {
        val verifier = pendingCodeVerifier
        pendingCodeVerifier = null
        return verifier
    }
}
