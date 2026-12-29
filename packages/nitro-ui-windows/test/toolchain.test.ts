import { describe, expect, test } from 'bun:test'
import { applyEnvironmentChanges, cachedEnvironment, developerEnvironmentKey, environmentChanges, isSecretVariable, withoutSecrets } from '../src/toolchain'

describe('developer environment secrets', () => {
  test('recognise secret-like variable names', () => {
    const secrets = [
      'NITRO_WINDOWS_CERT_PASSWORD', 'npm_config_password', 'GITHUB_TOKEN', 'NPM_TOKEN', 'AWS_SECRET_ACCESS_KEY', 'OPENAI_API_KEY', 'AZURE_CLIENT_SECRET',
      'SIGNING_PRIVATE_KEY', 'GIT_CREDENTIALS', 'DB_CONNECTION_STRING', 'KEY_PASSPHRASE',
      // Named in review: short forms, personal access tokens, keys, URLs and proxies that carry credentials.
      'PFX_PASS', 'DB_PWD', 'MYSQL_PWD', 'GH_PAT', 'SIGNING_KEY', 'DATABASE_URL', 'HTTPS_PROXY', 'HTTP_PROXY', 'NPM_AUTH', 'REDIS_URL',
    ]
    for (const name of secrets) expect([name, isSecretVariable(name)]).toEqual([name, true])
    const plain = [
      'PATH', 'Path', 'PATHEXT', 'PWD', 'VCToolsRedistDir', 'INCLUDE', 'LIB', 'LIBPATH', 'WindowsSdkDir', 'VSCMD_VER', 'VSCMD_ARG_HOST_ARCH', 'USERNAME',
      'KEYBOARD_LAYOUT', 'PROCESSOR_IDENTIFIER', 'NUMBER_OF_PROCESSORS', 'PASSIVE_MODE', 'UCRTVersion', 'ExtensionSdkDir', '__VSCMD_PREINIT_PATH',
    ]
    for (const name of plain) expect([name, isSecretVariable(name)]).toEqual([name, false])
  })

  test('leave secrets out of the environment VsDevCmd runs with', () => {
    expect(withoutSecrets({ PATH: 'C:\\bin', NITRO_WINDOWS_CERT_PASSWORD: 'hunter2', GITHUB_TOKEN: 'ghp', EMPTY: undefined })).toEqual({ PATH: 'C:\\bin' })
  })
})

describe('developer environment cache', () => {
  test("keep only what VsDevCmd added or changed, names compared without case", () => {
    const before = { Path: 'C:\\bin', USERNAME: 'someone', MY_SETTING: 'x' }
    const after = { PATH: 'C:\\VS\\bin;C:\\bin', USERNAME: 'someone', MY_SETTING: 'x', VSCMD_VER: '17.14', INCLUDE: 'C:\\VS\\include' }
    expect(environmentChanges(before, after)).toEqual({ PATH: 'C:\\VS\\bin;C:\\bin', VSCMD_VER: '17.14', INCLUDE: 'C:\\VS\\include' })
  })

  test('apply the changes to the current environment without a second PATH', () => {
    const applied = applyEnvironmentChanges({ Path: 'C:\\bin', HOME: 'C:\\home', GONE: undefined }, { PATH: 'C:\\VS\\bin;C:\\bin', VSCMD_VER: '17.14' })
    expect(applied).toEqual({ HOME: 'C:\\home', PATH: 'C:\\VS\\bin;C:\\bin', VSCMD_VER: '17.14' })
  })

  const key = developerEnvironmentKey({ installationPath: 'C:\\VS', installationVersion: '17.14.1' }, 'C:\\bin', 'x64', 'x64')

  test('use a current cache of changes without secrets', () => {
    expect(cachedEnvironment(JSON.stringify({ key: key, changes: { PATH: 'C:\\bin', VSCMD_VER: '17.14' } }), key)).toEqual({ PATH: 'C:\\bin', VSCMD_VER: '17.14' })
  })

  test('capture again over an older cache, one that holds a secret, or an unreadable one', () => {
    const format2 = JSON.stringify({ format: 2, path: 'C:\\VS', version: '17.14.1', PATH: 'C:\\bin' })
    expect(cachedEnvironment(JSON.stringify({ key: format2, environment: { PATH: 'C:\\bin' } }), key)).toBeUndefined()
    // The whole environment, as format 2 kept it, is not a cache of changes.
    expect(cachedEnvironment(JSON.stringify({ key: key, environment: { PATH: 'C:\\bin' } }), key)).toBeUndefined()
    expect(cachedEnvironment(JSON.stringify({ key: key, changes: { PATH: 'C:\\bin', NITRO_WINDOWS_CERT_PASSWORD: 'hunter2' } }), key)).toBeUndefined()
    expect(cachedEnvironment('{', key)).toBeUndefined()
    expect(key).toContain('"format":4')
  })
})
