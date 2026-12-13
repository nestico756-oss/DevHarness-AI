package ai.devharness.app.github

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.Assert.assertThrows

class GithubApiParserTest {
    @Test
    fun parsesRepositoriesAndPreservesPrivateStatus() {
        val result = GithubApiParser.parseRepositories(
            """[{"id":7,"name":"DevHarness-AI","owner":{"login":"nestico756-oss"},"description":"IDE","defaultBranch":"main","private":true}]""",
        )

        assertEquals(1, result.size)
        assertEquals("nestico756-oss", result.single().owner)
        assertEquals("main", result.single().defaultBranch)
        assertTrue(result.single().private)
    }

    @Test
    fun parsesProjectsAndEmptyCollections() {
        val projects = GithubApiParser.parseProjects(
            """[{"id":"project-1","owner":"acme","repository":"demo","defaultBranch":"main","private":false,"syncStatus":"ready"}]""",
        )
        assertEquals("project-1", projects.single().id)
        assertTrue(GithubApiParser.parseRepositories("[]").isEmpty())
        assertTrue(GithubApiParser.parseProjects("[]").isEmpty())
    }

    @Test
    fun parsesFileAndCommitsWithBackendContracts() {
        val files = GithubApiParser.parseFiles(
            """[{"name":"README.md","path":"README.md","type":"file","size":42}]""",
        )
        val commits = GithubApiParser.parseCommits(
            """[{"sha":"abc123","author":"Test","date":"2026-12-13","message":"Fix"}]""",
        )

        assertEquals("README.md", files.single().path)
        assertEquals("abc123", commits.single().sha)
    }

    @Test
    fun parsesBranchesAndDiff() {
        val branches = GithubApiParser.parseBranches(
            """{"current":"main","branches":["main","phase-2-github"]}""",
        )
        assertEquals("main", branches.first)
        assertEquals(listOf("main", "phase-2-github"), branches.second)
        assertEquals("contenido del diff", GithubApiParser.parseDiff("""{"diff":"contenido del diff"}"""))
    }

    @Test
    fun parsesSessionAndKeepsCredentialsOutOfModels() {
        val session = GithubApiParser.parseSession(
            """{"sessionToken":"opaque-session","login":"nestico756-oss","expiresAt":"2026-12-13"}""",
        )
        assertEquals("opaque-session", session.token)
        assertEquals("nestico756-oss", session.login)
    }

    @Test
    fun rejectsMalformedArrayPayloads() {
        assertThrows(org.json.JSONException::class.java) {
            GithubApiParser.parseRepositories("""{"not":"an array"}""")
        }
    }
}
