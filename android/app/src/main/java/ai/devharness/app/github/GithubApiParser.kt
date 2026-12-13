package ai.devharness.app.github

import org.json.JSONArray
import org.json.JSONObject

object GithubApiParser {
    fun parseAccount(response: String): GithubAccount {
        val json = JSONObject(response)
        return GithubAccount(
            login = json.optString("login"),
            name = json.optString("name").ifBlank { null },
            avatarUrl = json.optString("avatarUrl").ifBlank { null },
        )
    }

    fun parseRepositories(response: String): List<GithubRepository> =
        parseArray(response) { item ->
            GithubRepository(
                id = item.optLong("id"),
                name = item.optString("name"),
                owner = item.optJSONObject("owner")?.optString("login")
                    ?: item.optString("owner"),
                description = item.optString("description").ifBlank { null },
                defaultBranch = item.optString("defaultBranch"),
                private = item.optBoolean("private"),
            )
        }

    fun parseProjects(response: String): List<Project> =
        parseArray(response) { item ->
            Project(
                id = item.optString("id"),
                owner = item.optString("owner"),
                repository = item.optString("repository"),
                defaultBranch = item.optString("defaultBranch"),
                private = item.optBoolean("private"),
                syncStatus = item.optString("syncStatus"),
            )
        }

    fun parseFiles(response: String): List<FileEntry> =
        parseArray(response) { item ->
            FileEntry(
                name = item.optString("name"),
                path = item.optString("path"),
                type = item.optString("type"),
                size = item.optLong("size"),
            )
        }

    fun parseCommits(response: String): List<GitCommit> =
        parseArray(response) { item ->
            GitCommit(
                sha = item.optString("sha"),
                author = item.optString("author"),
                date = item.optString("date"),
                message = item.optString("message"),
            )
        }

    fun parseBranches(response: String): Pair<String, List<String>> {
        val json = JSONObject(response)
        val array = json.optJSONArray("branches") ?: JSONArray()
        return json.optString("current") to (0 until array.length()).map(array::optString)
    }

    fun parseDiff(response: String): String =
        JSONObject(response).optString("diff")

    fun parseSession(response: String): GithubSession =
        JSONObject(response).let { json ->
            GithubSession(
                token = json.getString("sessionToken"),
                login = json.getString("login"),
            )
        }

    private fun <T> parseArray(response: String, transform: (JSONObject) -> T): List<T> {
        val array = JSONArray(response)
        return (0 until array.length()).map { transform(array.getJSONObject(it)) }
    }
}
