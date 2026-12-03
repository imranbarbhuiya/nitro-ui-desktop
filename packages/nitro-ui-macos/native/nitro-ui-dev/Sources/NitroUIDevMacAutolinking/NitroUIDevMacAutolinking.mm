#ifdef DEBUG
#import <Foundation/Foundation.h>
#include <NitroUIDev/NitroUIDevAutolinking.hpp>

@interface NitroUIDevMacAutolinking : NSObject
@end

@implementation NitroUIDevMacAutolinking

+ (void)load {
  margelo::nitro::dev::registerHybridClasses();
}

@end
#endif
