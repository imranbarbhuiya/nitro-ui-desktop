#pragma once
#include <NitroUIRenderer/WinGestureRecognizer.hpp>
#include <memory>
#include <optional>

namespace margelo::nitro::renderer {

/** The JS callbacks the tap, pan and long-press recognizers share: whether one may begin, and its relations to others. */
template <typename Stub, typename Spec>
class RelatedGestureRecognizer : public Stub, public WinGestureRecognizer {
public:
  using ShouldBegin = Callback<bool(const std::shared_ptr<Spec>&, const std::shared_ptr<HybridViewSpec>&)>;
  using Relation = Callback<bool(const std::shared_ptr<Spec>&, const std::shared_ptr<HybridGestureRecognizerSpec>&)>;

  std::optional<ShouldBegin> getGestureRecognizerShouldBegin() override {
    return _shouldBegin;
  }
  void setGestureRecognizerShouldBegin(const std::optional<ShouldBegin>& value) override {
    _shouldBegin = value;
  }
  std::optional<Relation> getShouldRecognizeSimultaneouslyWith() override {
    return _simultaneously;
  }
  void setShouldRecognizeSimultaneouslyWith(const std::optional<Relation>& value) override {
    _simultaneously = value;
  }
  std::optional<Relation> getShouldRequireFailureOf() override {
    return _requireFailure;
  }
  void setShouldRequireFailureOf(const std::optional<Relation>& value) override {
    _requireFailure = value;
  }
  std::optional<Relation> getShouldBeRequiredToFailBy() override {
    return _requiredToFail;
  }
  void setShouldBeRequiredToFailBy(const std::optional<Relation>& value) override {
    _requiredToFail = value;
  }

protected:
  // Defined in Gestures.cpp, for the three recognizers.
  bool allowsBegin(const std::shared_ptr<WinView>& view) override;
  bool relates(GestureRelationKind kind, const std::shared_ptr<WinGestureRecognizer>& other) override;

private:
  std::optional<ShouldBegin> _shouldBegin;
  std::optional<Relation> _simultaneously;
  std::optional<Relation> _requireFailure;
  std::optional<Relation> _requiredToFail;
};

} // namespace margelo::nitro::renderer
