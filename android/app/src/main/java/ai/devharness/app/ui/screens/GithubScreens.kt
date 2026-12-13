package ai.devharness.app.ui.screens

import android.content.Intent
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.text.input.ImeAction
import ai.devharness.app.github.GithubRepository
import ai.devharness.app.github.GithubSessionStore
import ai.devharness.app.github.GithubViewModel
import ai.devharness.app.github.Project

@Composable
fun GithubScreen(
    contentPadding: PaddingValues,
    viewModel: GithubViewModel,
) {
    val context = LocalContext.current
    val account by viewModel.account.collectAsState()
    val repositories by viewModel.repositories.collectAsState()
    val loading by viewModel.repositoriesLoading.collectAsState()
    val error by viewModel.error.collectAsState()
    var query by remember { mutableStateOf("") }

    LazyColumn(
        modifier = Modifier.fillMaxSize().padding(contentPadding),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        item {
            Text("GitHub", style = MaterialTheme.typography.headlineMedium)
        }
        item {
            if (account == null) {
                Button(onClick = {
                    val authorizationUrl = viewModel.authorizationUrl() ?: return@Button
                    try {
                        context.startActivity(Intent(Intent.ACTION_VIEW, android.net.Uri.parse(authorizationUrl)))
                    } catch (_: Exception) {
                        GithubSessionStore.clearPendingCodeVerifier()
                        viewModel.setError("No se pudo abrir el navegador de autorización")
                    }
                }) {
                    Text("Conectar GitHub")
                }
            } else {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text("Conectado: ${account!!.login}", style = MaterialTheme.typography.titleMedium)
                    Button(onClick = viewModel::disconnect) { Text("Desconectar") }
                }
            }
        }
        item {
            OutlinedTextField(
                modifier = Modifier.fillMaxWidth(),
                value = query,
                onValueChange = {
                    query = it
                },
                label = { Text("Buscar repositorios") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = { viewModel.searchRepositories(query) }),
            )
        }
        if (account != null) {
            item {
                Button(onClick = {
                    if (query.isBlank()) viewModel.refreshRepositories()
                    else viewModel.searchRepositories(query)
                }) {
                    Text(if (query.isBlank()) "Actualizar repositorios" else "Buscar repositorios")
                }
            }
        } else {
            item {
                Text(
                    "Conecta GitHub para consultar tus repositorios.",
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        if (loading) item { CircularProgressIndicator() }
        error?.let { message ->
            item { Text(message, color = MaterialTheme.colorScheme.error) }
        }
        items(repositories) { repository ->
            RepositoryCard(repository, onCreate = { viewModel.createProject(repository) })
        }
        if (account != null && !loading && error == null && repositories.isEmpty()) {
            item {
                Text(
                    if (query.isBlank()) {
                        "No se encontraron repositorios accesibles."
                    } else {
                        "No hay repositorios que coincidan con «${query.trim()}»."
                    },
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

@Composable
private fun RepositoryCard(
    repository: GithubRepository,
    onCreate: () -> Unit,
) {
    Card(modifier = Modifier.fillMaxWidth()) {
        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("${repository.owner}/${repository.name}", style = MaterialTheme.typography.titleMedium)
            Text(
                repository.description ?: "Sin descripción",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Text(
                "rama: ${repository.defaultBranch} · ${if (repository.private) "privado" else "público"}",
                style = MaterialTheme.typography.bodySmall,
            )
            Button(onClick = onCreate) { Text("Crear proyecto") }
        }
    }
}

@Composable
fun ProjectsScreen(
    contentPadding: PaddingValues,
    viewModel: GithubViewModel,
    onOpenFiles: () -> Unit,
) {
    val projects by viewModel.projects.collectAsState()
    val loading by viewModel.projectsLoading.collectAsState()
    val error by viewModel.error.collectAsState()
    var query by remember { mutableStateOf("") }
    LazyColumn(
        modifier = Modifier.fillMaxSize().padding(contentPadding),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        item { Text("Proyectos", style = MaterialTheme.typography.headlineMedium) }
        item {
            OutlinedTextField(
                modifier = Modifier.fillMaxWidth(),
                value = query,
                onValueChange = { query = it },
                label = { Text("Buscar proyectos") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = { viewModel.searchProjects(query) }),
            )
        }
        item {
            Button(onClick = {
                if (query.isBlank()) viewModel.refreshProjects()
                else viewModel.searchProjects(query)
            }) {
                Text(if (query.isBlank()) "Actualizar proyectos" else "Buscar proyectos")
            }
        }
        if (loading) item { CircularProgressIndicator() }
        error?.let { item { Text(it, color = MaterialTheme.colorScheme.error) } }
        items(projects) { project ->
            ProjectCard(project, onOpen = {
                viewModel.selectProject(project)
                onOpenFiles()
            })
        }
        if (!loading && error == null && projects.isEmpty()) {
            item {
                Text(
                    if (query.isBlank()) {
                        "No hay proyectos locales registrados."
                    } else {
                        "No hay proyectos que coincidan con «${query.trim()}»."
                    },
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

@Composable
private fun ProjectCard(project: Project, onOpen: () -> Unit) {
    Card(
        modifier = Modifier.fillMaxWidth().clickable(onClick = onOpen),
    ) {
        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text("${project.owner}/${project.repository}", style = MaterialTheme.typography.titleMedium)
            Text("Rama principal: ${project.defaultBranch}")
            Text("Sincronización: ${project.syncStatus}")
        }
    }
}

@Composable
fun FilesScreen(
    contentPadding: PaddingValues,
    viewModel: GithubViewModel,
) {
    val files by viewModel.files.collectAsState()
    val fileContent by viewModel.fileContent.collectAsState()
    val projects by viewModel.projects.collectAsState()
    val selected = viewModel.selectedProjectId
    val error by viewModel.error.collectAsState()
    LazyColumn(
        modifier = Modifier.fillMaxSize().padding(contentPadding),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        item { Text("Archivos", style = MaterialTheme.typography.headlineMedium) }
        if (selected == null) {
            item { Text("Selecciona un proyecto desde la sección Proyectos.") }
        } else {
            items(files) { entry ->
                Card(
                    modifier = Modifier.fillMaxWidth().clickable {
                        if (entry.type == "directory") {
                            viewModel.refreshFiles(selected, entry.path)
                        } else if (entry.type == "file") {
                            viewModel.openFile(selected, entry.path)
                        }
                    },
                ) {
                    Column(modifier = Modifier.padding(12.dp)) {
                        Text(entry.path)
                        Text("${entry.type} · ${entry.size} bytes", style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
        }
        error?.let { item { Text(it, color = MaterialTheme.colorScheme.error) } }
        fileContent?.let { item { Card(modifier = Modifier.fillMaxWidth()) { Text(it, modifier = Modifier.padding(12.dp)) } } }
    }
}

@Composable
fun GitHistoryScreen(
    contentPadding: PaddingValues,
    viewModel: GithubViewModel,
) {
    val branches by viewModel.branches.collectAsState()
    val commits by viewModel.commits.collectAsState()
    val diff by viewModel.diff.collectAsState()
    val selected = viewModel.selectedProjectId
    val error by viewModel.error.collectAsState()
    var base by remember { mutableStateOf("") }
    var head by remember { mutableStateOf("HEAD") }

    LazyColumn(
        modifier = Modifier.fillMaxSize().padding(contentPadding),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        item { Text("Historial Git", style = MaterialTheme.typography.headlineMedium) }
        if (selected == null) {
            item { Text("Selecciona un proyecto desde la sección Proyectos.") }
        } else {
            item {
                Button(onClick = { viewModel.refreshGit(selected) }) { Text("Consultar ramas y commits") }
            }
            item { Text("Ramas: ${branches.joinToString()}", style = MaterialTheme.typography.bodyMedium) }
            items(commits) { commit ->
                Card(modifier = Modifier.fillMaxWidth()) {
                    Column(modifier = Modifier.padding(12.dp)) {
                        Text(commit.message, style = MaterialTheme.typography.titleSmall)
                        Text("${commit.author} · ${commit.date}")
                        Text(commit.sha.take(12), style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
            item {
                OutlinedTextField(
                    modifier = Modifier.fillMaxWidth(),
                    value = base,
                    onValueChange = { base = it },
                    label = { Text("Base") },
                    singleLine = true,
                )
            }
            item {
                OutlinedTextField(
                    modifier = Modifier.fillMaxWidth(),
                    value = head,
                    onValueChange = { head = it },
                    label = { Text("Head") },
                    singleLine = true,
                )
            }
            item {
                Button(onClick = { viewModel.loadDiff(selected, base, head) }) { Text("Ver diferencias") }
            }
            diff?.let { item { Card(modifier = Modifier.fillMaxWidth()) { Text(it, modifier = Modifier.padding(12.dp)) } } }
        }
        error?.let { item { Text(it, color = MaterialTheme.colorScheme.error) } }
    }
}
