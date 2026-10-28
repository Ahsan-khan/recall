# Compact view and saved zoom

The owner reported that the app felt too zoomed in to see the overall picture clearly.
Iris 0.4.2 reduces wasted space while retaining readable prompt text, and adds an accessible
native view-size control. No screenshot or user screen inspection was used.

The default native Electron zoom is 90%. Visible minus, percentage/reset and plus buttons live
in the toolbar. Ctrl/Cmd minus and plus adjust in ten-percentage-point steps; Ctrl/Cmd zero or
the percentage button restores 100%. The preference is saved in Iris settings and applied to
webContents at window creation and after page load, so it survives reloads and restarts.
Only numeric values from 70% through 130% are accepted. No new IPC channel is exposed.

The overview now uses the full window width, smaller headings and padding, denser request
cards, and side-by-side traced sequences when space permits. Sequence headings are outside
their card grid, which prevents empty columns from forcing step chains onto extra rows.
Prompt-reader body text stays at its prior readable size. The library rows and chrome are
more compact. Native title-bar controls retain a scale-adjusted reserved area. At narrow
effective viewports, an open prompt reader uses the full width and can be closed to return
to the overview. Scaling does not change source offsets, recovered prompt values or editing.

Tests use synthetic fixtures only. Main-process coverage checks native application, validation,
settings persistence, reload and restart. UI coverage checks controls, keyboard shortcuts and
native zoom geometry at 70%, 90%, 100% and 130%, at 900, 1280 and 2560-pixel window widths.
At 1280x820 and the 90% default, all 11 jobs in the synthetic overview fit above the fold.
The test harness resets native zoom to 100% for ordinary input-coordinate tests; the native
zoom geometry test changes the scale explicitly. No user project or real AI API is used.

Validation: 1,062 tests passed, four skipped, zero failed; all 263 corpus cases and 32 offscreen
UI checks passed. Built `dist/Iris Setup 0.4.2.exe` successfully.
Installed silently (exit 0); version and all five changed application files match the source.
No commit or push was made.
