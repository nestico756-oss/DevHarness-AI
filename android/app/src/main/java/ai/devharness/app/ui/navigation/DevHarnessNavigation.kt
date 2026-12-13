package ai.devharness.app.ui.navigation

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.navigation.NavDestination.Companion.hierarchy
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.lifecycle.viewmodel.compose.viewModel
import ai.devharness.app.ui.screens.FeatureScreen
import ai.devharness.app.ui.screens.HomeScreen
import ai.devharness.app.ui.screens.MoreScreen
import ai.devharness.app.ui.screens.SettingsScreen
import ai.devharness.app.github.GithubViewModel

private const val MORE_ROUTE = "more"

@Composable
fun DevHarnessNavigation(
    isDarkTheme: Boolean,
    onThemeChange: (Boolean) -> Unit,
) {
    val navController = rememberNavController()
    val githubViewModel: GithubViewModel = viewModel()
    val backStackEntry by navController.currentBackStackEntryAsState()
    val currentDestination = backStackEntry?.destination
    val bottomDestinations = listOf(
        AppDestination.HOME,
        AppDestination.PROJECTS,
        AppDestination.EDITOR,
    )

    Scaffold(
        bottomBar = {
            NavigationBar {
                bottomDestinations.forEach { destination ->
                    val selected = currentDestination?.hierarchy?.any {
                        it.route == destination.route
                    } == true
                    NavigationBarItem(
                        selected = selected,
                        onClick = {
                            navController.navigate(destination.route) {
                                popUpTo(navController.graph.findStartDestination().id) {
                                    saveState = true
                                }
                                launchSingleTop = true
                                restoreState = true
                            }
                        },
                        icon = {
                            Icon(
                                imageVector = when (destination) {
                                    AppDestination.HOME -> Icons.Default.Home
                                    AppDestination.PROJECTS -> Icons.Default.Search
                                    else -> Icons.Default.Edit
                                },
                                contentDescription = null,
                            )
                        },
                        label = { Text(destination.title) },
                    )
                }
                NavigationBarItem(
                    selected = currentDestination?.hierarchy?.any { it.route == MORE_ROUTE } == true
                        || AppDestination.entries.any { destination ->
                            destination.route == currentDestination?.route &&
                                destination !in bottomDestinations
                        },
                    onClick = {
                        navController.navigate(MORE_ROUTE) {
                            launchSingleTop = true
                        }
                    },
                    icon = {
                        Icon(
                            imageVector = Icons.Default.MoreVert,
                            contentDescription = null,
                        )
                    },
                    label = { Text("Más") },
                )
            }
        },
    ) { contentPadding ->
        NavHost(
            navController = navController,
            startDestination = AppDestination.HOME.route,
        ) {
            composable(AppDestination.HOME.route) {
                HomeScreen(
                    contentPadding = contentPadding,
                    onOpenProjects = { navController.navigate(AppDestination.PROJECTS.route) },
                    onOpenEditor = { navController.navigate(AppDestination.EDITOR.route) },
                    onOpenMore = { navController.navigate(MORE_ROUTE) },
                )
            }
            composable(MORE_ROUTE) {
                MoreScreen(
                    contentPadding = contentPadding,
                    onOpen = { navController.navigate(it.route) },
                )
            }
            AppDestination.entries
                .filterNot { it == AppDestination.HOME }
                .forEach { destination ->
                    composable(destination.route) {
                        if (destination == AppDestination.SETTINGS) {
                            SettingsScreen(
                                contentPadding = contentPadding,
                                isDarkTheme = isDarkTheme,
                                onThemeChange = onThemeChange,
                            )
                        } else {
                            FeatureScreen(
                                destination = destination,
                                contentPadding = contentPadding,
                                githubViewModel = githubViewModel,
                                onOpenFiles = { navController.navigate(AppDestination.FILES.route) },
                            )
                        }
                    }
                }
        }
    }
}
