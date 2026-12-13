package ai.devharness.app.ui.navigation

enum class AppDestination(
    val route: String,
    val title: String,
) {
    HOME("home", "Inicio"),
    PROJECTS("projects", "Proyectos"),
    EDITOR("editor", "Editor"),
    AI_CHAT("ai-chat", "Chat IA"),
    AGENTS("agents", "Agentes"),
    TERMINAL("terminal", "Terminal"),
    FILES("files", "Archivos"),
    GITHUB("github", "GitHub"),
    HISTORY("history", "Historial"),
    SETTINGS("settings", "Configuración"),
}
