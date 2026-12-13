package ai.devharness.app.github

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
