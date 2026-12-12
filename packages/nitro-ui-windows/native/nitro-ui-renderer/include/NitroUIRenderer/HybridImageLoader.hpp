#pragma once
#include <NitroUIRenderer/HybridImageLoaderStub.hpp>
#include <NitroUIRenderer/HybridImageSpec.hpp>
#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <variant>
#include <vector>

namespace margelo::nitro::renderer {

class HybridImageView;

/**
 Loads an image for image views, as upstream's iOS loader does: `load` runs once (its result is kept while
 `allowCaching`), and the image it gives (an `Image`, encoded bytes, or a bundled resource `{ resourceName }` from the
 app's `assets/` folder) is decoded on Nitro's thread pool, at the pixel size of the view that asks unless the view
 decodes at the original size. The last decoded image is kept while `allowCaching`, so a view asking for the same size
 shows it at once. A remote image is the bytes `load` fetched, so it goes through fetch and its rules.

 UI thread, which is the JavaScript thread.
 */
class HybridImageLoader final : public HybridImageLoaderStub {
public:
  using Source = std::variant<std::shared_ptr<HybridImageSpec>, ArrayBuffer, ImageResource>;
  using Load = Callback<Promise<Source>()>;

  HybridImageLoader(const Load& load, const std::optional<ImageLoaderOptions>& options);
  ~HybridImageLoader() override;

  Promise<std::shared_ptr<HybridImageSpec>> loadImage() override;
  void requestImage(const std::shared_ptr<HybridImageViewSpec>& forView) override;
  void dropImage(const std::shared_ptr<HybridImageViewSpec>& forView) override;
  /** As on iOS: forgets the source and the decoded image (a decode on its way is not kept). */
  void dispose() override;

  /** Shows the image in `view`, or starts loading it; `clearOnMiss` empties the view until it arrives. */
  void requestImage(HybridImageView& view, bool clearOnMiss);
  /** Forgets the request of `view`, so a result still on its way is not shown there. */
  static void cancelRequest(HybridImageView& view);

  /** A bundled resource's bytes and the density of the variant read (the SVG's or `@2x`'s: 1 or 2). */
  struct Resource {
    std::vector<uint8_t> bytes;
    double scale = 1;
    bool vector = false;
  };
  /**
   The bundled image named `name` for a display of `scale` pixels per point: `assets/<name>.imageset/image.svg`, or the
   `image@<n>x.png|jpg` variant the way UIKit picks one (the largest at or below the display's scale, else the smallest
   above), or for WebP the `assets/<name>_<n>x.dataset/image.webp` variant likewise. A name is one file name, not a
   path: separators, `..`, colons and device names are refused. Throws std::invalid_argument.
   */
  static Resource readResource(const std::string& name, double scale);
  static bool hasResource(const std::string& name);

  /**
   How many times loaders ran `load`, how many images they decoded and how many of those on the UI thread (none, unless
   something is broken), how many view requests failed (reported to the error handler, as on iOS), how many decodes
   are running on the thread pool, how many a runtime teardown abandoned (their results were dropped, not delivered),
   and how many waited for memory another decode held. The decode budget's state counts every decode, the ones
   `ImageFactory` starts too: the bytes reserved now, the decodes holding a reservation and waiting for one, and how many
   a runtime teardown abandoned while they waited.
   */
  struct Stats {
    size_t loads = 0;
    size_t decodes = 0;
    size_t decodesOnUIThread = 0;
    size_t failures = 0;
    size_t running = 0;
    size_t abandoned = 0;
    size_t budgetWaits = 0;
    uint64_t reservedBytes = 0;
    size_t decodesHolding = 0;
    size_t decodesWaiting = 0;
    size_t decodesAbandonedWaiting = 0;
    /** Decodes (from any API) that asked the decode budget for memory so far. */
    size_t decodesAsked = 0;
    /** Whether any decode made the decode budget (and its teardown hook) yet; `stats()` does not make it. */
    bool decodeBudgetMade = false;
  };
  static Stats stats();
  /** The folder images are saved in and may be read from besides the app's own (`saveToTemporaryFileAsync`). */
  static std::wstring temporaryFolder();

  struct State;

private:
  std::shared_ptr<State> _state;
};

} // namespace margelo::nitro::renderer
