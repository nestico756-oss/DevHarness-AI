package ai.devharness.app.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import ai.devharness.app.ui.navigation.AppDestination
import ai.devharness.app.github.GithubViewModel

@Composable
fun HomeScreen(
    contentPadding: PaddingValues,
    onOpenProjects: () -> Unit,
    onOpenEditor: () -> Unit,
    onOpenMore: () -> Unit,
) {
    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .padding(contentPadding),
        contentPadding = PaddingValues(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        item {
            Text("DevHarness AI", style = MaterialTheme.typography.headlineMedium)
        }
        item {
            Text(
                "La base de navegación está lista. Las herramientas de desarrollo todavía no están implementadas.",
                style = MaterialTheme.typography.bodyLarge,
            )
        }
        item {
            StatusCard(
                title = "Implementado",
                description = "Navegación inicial, cambio de tema oscuro/claro y conexión con GitHub/proyectos cuando el backend está configurado.",
                implemented = true,
            )
        }
        item {
            StatusCard(
                title = "Pendiente",
                description = "Edición, chat IA, terminal, agentes y ejecución remota; GitHub requiere una App y backend HTTPS configurados.",
                implemented = false,
            )
        }
        item {
            Button(onClick = onOpenProjects, modifier = Modifier.fillMaxWidth()) {
                Text("Abrir proyectos")
            }
        }
        item {
            Button(onClick = onOpenEditor, modifier = Modifier.fillMaxWidth()) {
                Text("Abrir editor")
            }
        }
        item {
            Button(onClick = onOpenMore, modifier = Modifier.fillMaxWidth()) {
                Text("Ver todas las secciones")
            }
        }
    }
}

@Composable
fun MoreScreen(
    contentPadding: PaddingValues,
    onOpen: (AppDestination) -> Unit,
) {
    val destinations = listOf(
        AppDestination.AI_CHAT,
        AppDestination.AGENTS,
        AppDestination.TERMINAL,
        AppDestination.FILES,
        AppDestination.GITHUB,
        AppDestination.HISTORY,
        AppDestination.SETTINGS,
    )

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .padding(contentPadding),
        contentPadding = PaddingValues(20.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        item {
            Text("Secciones", style = MaterialTheme.typography.headlineMedium)
            Spacer(Modifier.height(8.dp))
        }
        items(destinations) { destination ->
            Button(
                onClick = { onOpen(destination) },
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text(destination.title)
            }
        }
    }
}

@Composable
fun FeatureScreen(
    destination: AppDestination,
    contentPadding: PaddingValues,
    githubViewModel: GithubViewModel,
    onOpenFiles: () -> Unit,
) {
    when (destination) {
        AppDestination.GITHUB -> GithubScreen(contentPadding, githubViewModel)
        AppDestination.PROJECTS -> ProjectsScreen(contentPadding, githubViewModel, onOpenFiles)
        AppDestination.FILES -> FilesScreen(contentPadding, githubViewModel)
        AppDestination.HISTORY -> GitHistoryScreen(contentPadding, githubViewModel)
        else -> {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(contentPadding)
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Text(destination.title, style = MaterialTheme.typography.headlineMedium)
        StatusCard(
            title = "Pendiente de implementación",
            description = "Esta sección todavía no proporciona esta funcionalidad.",
            implemented = false,
        )
    }
        }
    }
}

@Composable
fun SettingsScreen(
    contentPadding: PaddingValues,
    isDarkTheme: Boolean,
    onThemeChange: (Boolean) -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(contentPadding)
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Text("Configuración", style = MaterialTheme.typography.headlineMedium)
        Card(modifier = Modifier.fillMaxWidth()) {
            androidx.compose.foundation.layout.Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(16.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("Tema oscuro", style = MaterialTheme.typography.titleMedium)
                    Text(
                        "El cambio se aplica durante esta sesión.",
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }
                Switch(
                    checked = isDarkTheme,
                    onCheckedChange = onThemeChange,
                )
            }
        }
        StatusCard(
            title = "Implementado",
            description = "Selector de tema oscuro y claro.",
            implemented = true,
        )
        StatusCard(
            title = "Pendiente",
            description = "El resto de las preferencias todavía no está disponible.",
            implemented = false,
        )
    }
}

@Composable
private fun StatusCard(
    title: String,
    description: String,
    implemented: Boolean,
) {
    Card(modifier = Modifier.fillMaxWidth()) {
        Column(modifier = Modifier.padding(16.dp)) {
            Text(
                title,
                color = if (implemented) {
                    MaterialTheme.colorScheme.primary
                } else {
                    MaterialTheme.colorScheme.onSurfaceVariant
                },
                style = MaterialTheme.typography.titleMedium,
            )
            Spacer(Modifier.height(4.dp))
            Text(description, style = MaterialTheme.typography.bodyMedium)
        }
    }
}
