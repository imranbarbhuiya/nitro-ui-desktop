# Same as nitro-ui-runtime/android/cmake/ImportHostCompilers.cmake: use the prebuilt
# nitro-hermes-windows64 hermesc/shermes instead of building host compilers.
add_executable(imported-hermesc IMPORTED)
set_target_properties(imported-hermesc PROPERTIES IMPORTED_LOCATION "${NITRO_HERMESC}")
add_executable(imported-shermes IMPORTED)
set_target_properties(imported-shermes PROPERTIES IMPORTED_LOCATION "${NITRO_SHERMES}")
