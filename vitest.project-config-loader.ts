export async function loadVitestProjectConfig(projectConfigPath: string) {
  const projectModule = await import(new URL(`./${projectConfigPath}`, import.meta.url).href);
  return projectModule.default ?? projectModule;
}

export function resolveVitestProjectConfigs(projects: readonly string[]) {
  return projects.map((projectConfigPath) => () => loadVitestProjectConfig(projectConfigPath));
}
