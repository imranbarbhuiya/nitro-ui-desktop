#include "SymbolGlyphs.hpp"
#include <algorithm>
#include <array>
#include <string_view>
#include <utility>

namespace margelo::nitro::renderer {
namespace {

// Sorted by name for the binary search.
constexpr auto kGlyphs = std::to_array<std::pair<std::string_view, wchar_t>>({
    {"airplane", 0xE709}, {"alarm", 0xEA8F}, {"alarm.fill", 0xEA8F}, {"archivebox", 0xE7B8},
    {"archivebox.fill", 0xE7B8}, {"arrow.2.circlepath", 0xE895}, {"arrow.clockwise", 0xE72C}, {"arrow.counterclockwise", 0xE7A7},
    {"arrow.down", 0xE74B}, {"arrow.down.circle", 0xE896}, {"arrow.left", 0xE72B}, {"arrow.right", 0xE72A},
    {"arrow.triangle.2.circlepath", 0xE895}, {"arrow.up", 0xE74A}, {"arrow.up.circle", 0xE898}, {"arrow.up.right", 0xE8A7},
    {"arrowtriangle.down.fill", 0xF08E}, {"arrowtriangle.left.fill", 0xF08D}, {"arrowtriangle.right.fill", 0xF08F}, {"arrowtriangle.up.fill", 0xF090},
    {"backward.end.fill", 0xE892}, {"backward.fill", 0xEB9E}, {"bag", 0xE719}, {"bag.fill", 0xE719},
    {"battery.0", 0xE850}, {"battery.100", 0xE83F}, {"battery.100.bolt", 0xEA93}, {"battery.25", 0xE852},
    {"battery.50", 0xE855}, {"bell", 0xEA8F}, {"bell.fill", 0xEA8F}, {"bell.slash", 0xE7ED},
    {"bell.slash.fill", 0xE7ED}, {"bolt", 0xE945}, {"bolt.fill", 0xE945}, {"book", 0xE8F1},
    {"book.fill", 0xE8F1}, {"bookmark", 0xE8A4}, {"bookmark.fill", 0xE8A4}, {"briefcase", 0xE821},
    {"briefcase.fill", 0xEB4E}, {"bubble.left", 0xE8BD}, {"bubble.left.and.bubble.right", 0xE8F2}, {"bubble.left.and.bubble.right.fill", 0xE8F2},
    {"bubble.left.fill", 0xE8BD}, {"bubble.right", 0xE8BD}, {"bubble.right.fill", 0xE8BD}, {"building.columns", 0xE825},
    {"building.columns.fill", 0xE825}, {"bus", 0xEB47}, {"bus.fill", 0xEB47}, {"calendar", 0xE787},
    {"calendar.circle", 0xE787}, {"camera", 0xE722}, {"camera.fill", 0xE722}, {"car", 0xE804},
    {"car.fill", 0xE804}, {"cart", 0xE7BF}, {"cart.fill", 0xE7BF}, {"chart.bar", 0xE9D2},
    {"chart.bar.fill", 0xE9D2}, {"chart.line.downtrend.xyaxis", 0xEB11}, {"chart.line.uptrend.xyaxis", 0xEB0F}, {"chart.pie", 0xEB05},
    {"chart.pie.fill", 0xEB05}, {"chart.xyaxis.line", 0xE9D2}, {"checklist", 0xE9D5}, {"checkmark", 0xE73E},
    {"checkmark.circle", 0xE930}, {"checkmark.circle.fill", 0xEC61}, {"checkmark.square", 0xE73A}, {"checkmark.square.fill", 0xE73A},
    {"chevron.down", 0xE70D}, {"chevron.left", 0xE76B}, {"chevron.right", 0xE76C}, {"chevron.up", 0xE70E},
    {"circle", 0xEA3A}, {"circle.fill", 0xEA3B}, {"clock", 0xE917}, {"clock.arrow.circlepath", 0xE81C},
    {"clock.fill", 0xE917}, {"cloud", 0xE753}, {"cloud.fill", 0xE753}, {"cpu", 0xE950},
    {"creditcard", 0xE8C7}, {"creditcard.fill", 0xE8C7}, {"cup.and.saucer", 0xEC32}, {"cup.and.saucer.fill", 0xEC32},
    {"desktopcomputer", 0xE7F4}, {"display", 0xE7F4}, {"doc", 0xE8A5}, {"doc.fill", 0xE8A5},
    {"doc.on.doc", 0xE8C8}, {"doc.on.doc.fill", 0xE8C8}, {"doc.text", 0xE8A5}, {"doc.text.fill", 0xE8A5},
    {"drop", 0xEB42}, {"drop.fill", 0xEB42}, {"ellipsis", 0xE712}, {"ellipsis.circle", 0xE712},
    {"envelope", 0xE715}, {"envelope.fill", 0xE8A8}, {"exclamationmark", 0xE8C9}, {"exclamationmark.circle", 0xE783},
    {"exclamationmark.circle.fill", 0xE783}, {"exclamationmark.triangle", 0xE7BA}, {"exclamationmark.triangle.fill", 0xF736}, {"eye", 0xE890},
    {"eye.fill", 0xE890}, {"eye.slash", 0xED1A}, {"eye.slash.fill", 0xED1A}, {"face.smiling", 0xE76E},
    {"face.smiling.inverse", 0xE76E}, {"ferry", 0xEB48}, {"ferry.fill", 0xEB48}, {"figure.run", 0xE805},
    {"figure.walk", 0xE805}, {"film", 0xE8B2}, {"film.fill", 0xE8B2}, {"flag", 0xE7C1},
    {"flag.fill", 0xE7C1}, {"flashlight.on.fill", 0xE754}, {"folder", 0xE8B7}, {"folder.badge.plus", 0xE8F4},
    {"folder.fill", 0xE8D5}, {"forward.end.fill", 0xE893}, {"forward.fill", 0xEB9D}, {"function", 0xE94B},
    {"gamecontroller", 0xE7FC}, {"gamecontroller.fill", 0xE7FC}, {"gear", 0xE713}, {"gearshape", 0xE713},
    {"gearshape.fill", 0xF8B0}, {"gift", 0xF133}, {"gift.fill", 0xF133}, {"globe", 0xE774},
    {"graduationcap", 0xE7BE}, {"graduationcap.fill", 0xE7BE}, {"hammer", 0xE90F}, {"hammer.fill", 0xE90F},
    {"hand.thumbsdown", 0xE8E0}, {"hand.thumbsdown.fill", 0xF3C0}, {"hand.thumbsup", 0xE8E1}, {"hand.thumbsup.fill", 0xF3BF},
    {"headphones", 0xE7F6}, {"heart", 0xEB51}, {"heart.fill", 0xEB52}, {"heart.slash", 0xEA92},
    {"house", 0xE80F}, {"house.fill", 0xEA8A}, {"icloud", 0xE753}, {"icloud.and.arrow.down", 0xEBD3},
    {"icloud.fill", 0xE753}, {"info.circle", 0xE946}, {"info.circle.fill", 0xF167}, {"iphone", 0xE8EA},
    {"key", 0xE8D7}, {"key.fill", 0xE8D7}, {"keyboard", 0xE92E}, {"ladybug", 0xEBE8},
    {"ladybug.fill", 0xEBE8}, {"laptopcomputer", 0xE7F8}, {"leaf", 0xE8BE}, {"leaf.fill", 0xE8BE},
    {"lightbulb", 0xEA80}, {"lightbulb.fill", 0xEA80}, {"line.3.horizontal", 0xE700}, {"line.3.horizontal.decrease", 0xE71C},
    {"link", 0xE71B}, {"list.bullet", 0xE8FD}, {"location", 0xE81D}, {"location.fill", 0xE81D},
    {"lock", 0xE72E}, {"lock.fill", 0xE72E}, {"lock.open", 0xE785}, {"lock.open.fill", 0xE785},
    {"magnifyingglass", 0xE721}, {"map", 0xE800}, {"map.fill", 0xE800}, {"mappin", 0xE707},
    {"mappin.and.ellipse", 0xE707}, {"mappin.circle.fill", 0xE707}, {"medal", 0xEC1B}, {"medal.fill", 0xEC1B},
    {"megaphone", 0xE789}, {"megaphone.fill", 0xE789}, {"message", 0xE8BD}, {"message.fill", 0xE8BD},
    {"mic", 0xE720}, {"mic.fill", 0xF8B1}, {"mic.slash", 0xEC54}, {"mic.slash.fill", 0xEC54},
    {"minus", 0xE738}, {"minus.circle", 0xECC9}, {"minus.circle.fill", 0xECC9}, {"moon", 0xE708},
    {"moon.fill", 0xE708}, {"moon.zzz", 0xE708}, {"moon.zzz.fill", 0xE708}, {"music.note", 0xE8D6},
    {"network", 0xE968}, {"paintbrush", 0xE771}, {"paintbrush.fill", 0xE771}, {"paintpalette", 0xE790},
    {"paintpalette.fill", 0xE790}, {"paperclip", 0xE723}, {"paperplane", 0xE724}, {"paperplane.fill", 0xE725},
    {"pause", 0xE769}, {"pause.circle", 0xF2D9}, {"pause.circle.fill", 0xF2D9}, {"pause.fill", 0xE769},
    {"pencil", 0xE70F}, {"percent", 0xE94C}, {"person", 0xE77B}, {"person.2", 0xE716},
    {"person.2.fill", 0xE716}, {"person.3", 0xE902}, {"person.3.fill", 0xE902}, {"person.badge.plus", 0xE8FA},
    {"person.circle", 0xE77B}, {"person.circle.fill", 0xEA8C}, {"person.fill", 0xEA8C}, {"phone", 0xE717},
    {"phone.down", 0xE778}, {"phone.down.fill", 0xE778}, {"phone.fill", 0xE717}, {"photo", 0xE8B9},
    {"photo.fill", 0xE8B9}, {"photo.on.rectangle", 0xE7AA}, {"pin", 0xE718}, {"pin.fill", 0xE841},
    {"play", 0xE768}, {"play.circle", 0xE768}, {"play.circle.fill", 0xF5B0}, {"play.fill", 0xF5B0},
    {"plus", 0xE710}, {"plus.circle", 0xECC8}, {"plus.circle.fill", 0xECC8}, {"power", 0xE7E8},
    {"printer", 0xE749}, {"printer.fill", 0xE749}, {"puzzlepiece", 0xEA86}, {"puzzlepiece.fill", 0xEA86},
    {"questionmark", 0xE897}, {"questionmark.circle", 0xE9CE}, {"questionmark.circle.fill", 0xE9CE}, {"repeat", 0xE8EE},
    {"repeat.1", 0xE8ED}, {"rosette", 0xEC1B}, {"shield", 0xEA18}, {"shield.fill", 0xEA18},
    {"shippingbox", 0xE7B8}, {"shippingbox.fill", 0xE7B8}, {"shuffle", 0xE8B1}, {"sidebar.leading", 0xE700},
    {"sidebar.left", 0xE700}, {"sidebar.right", 0xE700}, {"sidebar.trailing", 0xE700}, {"slider.horizontal.3", 0xE9E9},
    {"speaker.slash", 0xE74F}, {"speaker.slash.fill", 0xE74F}, {"speaker.wave.2", 0xE767}, {"speaker.wave.2.fill", 0xE767},
    {"square", 0xE739}, {"square.and.arrow.down", 0xE896}, {"square.and.arrow.up", 0xE72D}, {"square.and.pencil", 0xE70F},
    {"square.grid.2x2", 0xF0E2}, {"square.grid.2x2.fill", 0xF0E2}, {"star", 0xE734}, {"star.fill", 0xE735},
    {"star.leadinghalf.filled", 0xE7C6}, {"stop", 0xE71A}, {"stop.fill", 0xEE95}, {"stopwatch", 0xE916},
    {"stopwatch.fill", 0xE916}, {"sun.max", 0xE706}, {"sun.max.fill", 0xE706}, {"sun.min", 0xEC8A},
    {"sun.min.fill", 0xEC8A}, {"tag", 0xE8EC}, {"tag.fill", 0xE8EC}, {"target", 0xF272},
    {"terminal", 0xE756}, {"terminal.fill", 0xE756}, {"timer", 0xE916}, {"tram", 0xEB4D},
    {"tram.fill", 0xEB4D}, {"trash", 0xE74D}, {"trash.fill", 0xE74D}, {"tray", 0xE715},
    {"tray.fill", 0xE715}, {"tray.full", 0xE715}, {"tray.full.fill", 0xE715}, {"video", 0xE714},
    {"video.fill", 0xEA0C}, {"waveform.path.ecg", 0xE95E}, {"wifi", 0xE701}, {"wifi.slash", 0xF384},
    {"wind", 0xEBE6}, {"wrench", 0xE90F}, {"wrench.and.screwdriver", 0xE90F}, {"wrench.fill", 0xE90F},
    {"xmark", 0xE711}, {"xmark.circle", 0xEA39}, {"xmark.circle.fill", 0xEA39},
});
static_assert(std::is_sorted(kGlyphs.begin(), kGlyphs.end(), [](const auto& a, const auto& b) { return a.first < b.first; }));

/** The character of a name that is one three-byte UTF-8 sequence in the private use area (U+E000 to U+F8FF), or 0. */
wchar_t privateUseCharacter(const std::string& name) {
  if (name.size() != 3) return 0;
  const auto byte = [&name](size_t index) { return static_cast<unsigned char>(name[index]); };
  if ((byte(0) & 0xF0) != 0xE0 || (byte(1) & 0xC0) != 0x80 || (byte(2) & 0xC0) != 0x80) return 0;
  const int code = ((byte(0) & 0x0F) << 12) | ((byte(1) & 0x3F) << 6) | (byte(2) & 0x3F);
  return code >= 0xE000 && code <= 0xF8FF ? static_cast<wchar_t>(code) : 0;
}

} // namespace

wchar_t symbolGlyph(const std::string& name) {
  const auto found = std::lower_bound(kGlyphs.begin(), kGlyphs.end(), name, [](const auto& entry, const std::string& value) { return entry.first < value; });
  if (found != kGlyphs.end() && found->first == name) return found->second;
  return privateUseCharacter(name);
}

} // namespace margelo::nitro::renderer
