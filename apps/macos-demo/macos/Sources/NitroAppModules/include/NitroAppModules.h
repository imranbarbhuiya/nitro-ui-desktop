#pragma once

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
  int totalItems;
  int activeCells;
  int pooledCells;
  int liveCells;
  double scrollOffsetY;
  double maxScrollOffsetY;
  int firstVisibleRow;
  int lastVisibleRow;
} NitroDemoListMetricsC;

typedef NitroDemoListMetricsC (*NitroDemoListMetricsProvider)(void);
typedef void (*NitroDemoShowAboutHandler)(void);
typedef void (*NitroDemoWindowSizeProvider)(double* width, double* height);

void nitroDemoSetHostCallbacks(
  NitroDemoListMetricsProvider listMetricsProvider,
  NitroDemoShowAboutHandler showAboutHandler,
  NitroDemoWindowSizeProvider windowSizeProvider
);

void nitroUIRegisterAppModules(void);

#ifdef __cplusplus
}
#endif
