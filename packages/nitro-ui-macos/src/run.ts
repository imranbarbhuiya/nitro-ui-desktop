export async function run(
  command: string[],
  options: {
    cwd: string
    env?: Record<string, string | undefined>
  },
): Promise<void> {
  const child = Bun.spawn(command, {
    cwd: options.cwd,
    env: options.env ?? process.env,
    stdin: 'inherit',
    stdout: 'inherit',
    stderr: 'inherit',
  })
  const status = await child.exited
  if (status !== 0) {
    throw new Error(`Command failed (${status}): ${command.join(' ')}`)
  }
}

export async function runCapture(
  command: string[],
  options: {
    cwd: string
    env?: Record<string, string | undefined>
  },
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const child = Bun.spawn(command, {
    cwd: options.cwd,
    env: options.env ?? process.env,
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  return { stdout: stdout, stderr: stderr, exitCode: exitCode }
}
