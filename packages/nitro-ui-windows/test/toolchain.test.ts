import { describe, expect, test } from 'bun:test'
import { cachedEnvironment, developerEnvironmentKey, isSecretVariable, withoutSecrets } from '../src/toolchain'

describe('developer environment secrets', () => {
  test('recognise secret-like variable names', () => {
    for (const name of ['NITRO_WINDOWS_CERT_PASSWORD', 'npm_config_password', 'GITHUB_TOKEN', 'NPM_TOKEN', 'AWS_SECRET_ACCESS_KEY', 'OPENAI_API_KEY', 'AZURE_CLIENT_SECRET', 'SIGNING_PRIVATE_KEY', 'GIT_CREDENTIALS', 'DB_CONNECTION_STRING', 'KEY_PASSPHRASE']) {
      expect(isSecretVariable(name)).toBe(true)
    }
    for (const name of ['PATH', 'PWD', 'VCToolsRedistDir', 'INCLUDE', 'LIB', 'WindowsSdkDir', 'VSCMD_VER', 'USERNAME', 'KEYBOARD_LAYOUT']) {
      expect(isSecretVariable(name)).toBe(false)
    }
  })

  test('leave secrets out of the environment VsDevCmd gets and returns', () => {
    expect(withoutSecrets({ PATH: 'C:\\bin', NITRO_WINDOWS_CERT_PASSWORD: 'hunter2', GITHUB_TOKEN: 'ghp', EMPTY: undefined })).toEqual({ PATH: 'C:\\bin' })
  })

  const key = developerEnvironmentKey({ installationPath: 'C:\\VS', installationVersion: '17.14.1' }, 'C:\\bin')

  test('use a current cache without secrets', () => {
    expect(cachedEnvironment(JSON.stringify({ key: key, environment: { PATH: 'C:\\bin', VSCMD_VER: '17.14' } }), key)).toEqual({ PATH: 'C:\\bin', VSCMD_VER: '17.14' })
  })

  test('capture again over an older cache, one that holds a secret, or an unreadable one', () => {
    const older = JSON.stringify({ path: 'C:\\VS', version: '17.14.1', PATH: 'C:\\bin' })
    expect(cachedEnvironment(JSON.stringify({ key: older, environment: { PATH: 'C:\\bin' } }), key)).toBeUndefined()
    expect(cachedEnvironment(JSON.stringify({ key: key, environment: { PATH: 'C:\\bin', NITRO_WINDOWS_CERT_PASSWORD: 'hunter2' } }), key)).toBeUndefined()
    expect(cachedEnvironment('{', key)).toBeUndefined()
    expect(key).toContain('"format":2')
  })
})
