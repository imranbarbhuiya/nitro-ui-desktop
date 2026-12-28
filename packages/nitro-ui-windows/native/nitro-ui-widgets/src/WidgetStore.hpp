// The files the app and its widget provider share.
#pragma once

#include <NitroWidgets/WidgetFamily.hpp>
#include <filesystem>
#include <optional>
#include <string>

namespace margelo::nitro::widgets::store {

/** `LocalState\NitroWidgets` of the installed package, or `%LOCALAPPDATA%\<app ID>\NitroWidgets` without one. Created if missing. */
const std::filesystem::path& directory();

/** Whether the process belongs to an installed package, which widgets need. */
bool isPackaged();

std::filesystem::path dataFile(const std::string& kind);
std::filesystem::path timelineFile(const std::string& kind, WidgetFamily family);

/** The file's contents, or nothing when there is no such file. Throws std::runtime_error when it cannot be read. */
std::optional<std::string> read(const std::filesystem::path& file);
/** Replaces the file in one step, so a reader in the other process never sees half of it. */
void write(const std::filesystem::path& file, const std::string& contents);
void remove(const std::filesystem::path& file);

} // namespace margelo::nitro::widgets::store
