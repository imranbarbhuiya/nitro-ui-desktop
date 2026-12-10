import { describe, expect, test } from 'bun:test'
import { cmakeQuote, comparableWindowsPath, isInsidePath, sameWindowsPath, toCMakePath } from '../src/paths'

describe('Windows paths', () => {
  test('compare case-insensitively, with either slash and any drive-letter case', () => {
    expect(sameWindowsPath('C:\\Users\\Dev\\My App', 'c:/users/dev/my app/')).toBe(true)
    expect(sameWindowsPath('\\\\?\\D:\\code\\My Apps\\Scratch', 'd:\\Code\\MY APPS\\scratch')).toBe(true)
    expect(sameWindowsPath('C:\\a\\b\\..\\c', 'C:\\a\\c')).toBe(true)
    expect(sameWindowsPath('C:\\a', 'D:\\a')).toBe(false)
  })

  test('normalize to one form', () => {
    expect(comparableWindowsPath('D:/Code/My App/')).toBe('d:\\code\\my app')
    expect(comparableWindowsPath('C:\\')).toBe('c:\\')
    expect(comparableWindowsPath('\\\\?\\UNC\\server\\share\\x')).toBe('\\\\server\\share\\x')
  })

  test('check containment with Windows rules', () => {
    expect(isInsidePath('C:\\Apps\\My App\\.nitro\\windows\\x', 'c:/apps/my app/.nitro/windows', 'win32')).toBe(true)
    expect(isInsidePath('C:\\Apps\\My App\\.nitro\\windows', 'C:\\Apps\\My App\\.nitro\\windows', 'win32')).toBe(true)
    expect(isInsidePath('C:\\Apps\\My App\\.nitro\\windows-old', 'C:\\Apps\\My App\\.nitro\\windows', 'win32')).toBe(false)
    expect(isInsidePath('D:\\Apps\\My App\\.nitro\\windows\\x', 'C:\\Apps\\My App\\.nitro\\windows', 'win32')).toBe(false)
    expect(isInsidePath('D:\\anything', 'D:\\', 'win32')).toBe(true)
  })

  test('check containment with POSIX rules elsewhere', () => {
    expect(isInsidePath('/apps/My App/.nitro/windows/x', '/apps/My App/.nitro/windows', 'darwin')).toBe(true)
    expect(isInsidePath('/apps/my app/.nitro/windows/x', '/apps/My App/.nitro/windows', 'darwin')).toBe(false)
    expect(isInsidePath('/apps/My App/.nitro/windows-old', '/apps/My App/.nitro/windows', 'darwin')).toBe(false)
  })

  test('become CMake paths with forward slashes', () => {
    expect(toCMakePath('C:\\Program Files (x86)\\Microsoft Visual Studio\\2022')).toBe('C:/Program Files (x86)/Microsoft Visual Studio/2022')
    expect(toCMakePath('\\\\?\\D:\\My Apps')).toBe('D:/My Apps')
  })

  test('quote as one CMake argument, spaces and all', () => {
    expect(cmakeQuote('C:/Program Files/LLVM/bin/clang.exe')).toBe('"C:/Program Files/LLVM/bin/clang.exe"')
    expect(cmakeQuote('a;b')).toBe('"a\\;b"')
    expect(cmakeQuote('${HOME}')).toBe('"\\${HOME}"')
    expect(cmakeQuote('say "hi"')).toBe('"say \\"hi\\""')
    expect(cmakeQuote('C:\\x')).toBe('"C:\\\\x"')
  })
})
