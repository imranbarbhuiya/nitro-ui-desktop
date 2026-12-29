/** The app's arguments: in Debug, the dev server to load from (or none), then the ones given after `--`. */
export function launchArguments(options: { release: boolean; noDevServer?: boolean; serverURL: string; appArgs?: readonly string[] }): string[] {
  const args: string[] = []
  if (options.release === false) {
    if (options.noDevServer === true) args.push('-NitroUINoDevServer', 'YES')
    else args.push('-NitroUIDevServerURL', options.serverURL)
  }
  return [...args, ...(options.appArgs ?? [])]
}
