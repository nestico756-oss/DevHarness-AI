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
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavHostController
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

internal const val MORE_ROUTE = "more"

private val bottomDestinations = listOf(
    AppDestination.HOME,
    AppDestination.PROJECTS,
    AppDestination.EDITOR,
)

internal fun isBottomNavigationSelected(currentRoute: String?, destination: AppDestination): Boolean =
    currentRoute == destination.route

internal fun isMoreNavigationSelected(currentRoute: String?): Boolean =
    currentRoute == MORE_ROUTE
        || AppDestination.entries.any { it.route == currentRoute && it !in bottomDestinations }

internal fun shouldNavigate(currentRoute: String?, targetRoute: String): Boolean =
    currentRoute != targetRoute

@Composable
fun DevHarnessNavigation(
    isDarkTheme: Boolean,
    onThemeChange: (Boolean) -> Unit,
) {
    val navController = rememberNavController()
    val githubViewModel: GithubViewModel = viewModel()
    val backStackEntry by navController.currentBackStackEntryAsState()
    val currentDestination = backStackEntry?.destination
    val currentRoute = currentDestination?.route

    Scaffold(
        bottomBar = {
            NavigationBar {
                bottomDestinations.forEach { destination ->
                    NavigationBarItem(
                        selected = isBottomNavigationSelected(currentRoute, destination),
                        onClick = {
                            navController.navigateTopLevel(destination.route)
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
                    selected = isMoreNavigationSelected(currentRoute),
                    onClick = {
                        navController.navigateTopLevel(MORE_ROUTE)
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
                    onOpenProjects = { navController.navigateTopLevel(AppDestination.PROJECTS.route) },
                    onOpenEditor = { navController.navigateTopLevel(AppDestination.EDITOR.route) },
                    onOpenMore = { navController.navigateTopLevel(MORE_ROUTE) },
                )
            }
            composable(MORE_ROUTE) {
                MoreScreen(
                    contentPadding = contentPadding,
                    onOpen = { navController.navigateFromMore(it.route) },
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
                                onOpenFiles = {
                                    navController.navigateChild(
                                        AppDestination.FILES.route,
                                        AppDestination.PROJECTS.route,
                                    )
                                },
                            )
                        }
                    }
                }
        }
    }
}

private fun NavHostController.navigateTopLevel(route: String) {
    if (!shouldNavigate(currentDestination?.route, route)) return
    navigate(route) {
        popUpTo(graph.findStartDestination().id) {
            saveState = true
        }
        launchSingleTop = true
        restoreState = true
    }
}

private fun NavHostController.navigateFromMore(route: String) {
    if (!shouldNavigate(currentDestination?.route, route)) return
    navigate(route) {
        popUpTo(MORE_ROUTE)
        launchSingleTop = true
    }
}

private fun NavHostController.navigateChild(route: String, parentRoute: String) {
    if (!shouldNavigate(currentDestination?.route, route)) return
    navigate(route) {
        popUpTo(parentRoute)
        launchSingleTop = true
    }
}
