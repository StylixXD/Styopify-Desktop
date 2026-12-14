# Desktop UI review — 7 December 2026

Scope: improve the existing React/Electron desktop interface using the explicitly requested UI/UX Pro Max skill, MotionSites and React Bits. The pasted engineering brief is supporting context, not authorization to claim a full product audit or release certification. Existing uncommitted source replacements are preserved.

## Direction
Artwork leads, controls stay predictable. Use the existing font choices and user accent, layered neutral surfaces, a distinct navigation rail, generous artwork, and compact native controls. Keep all three Home layouts, Albums, Artists, player styles and settings. Motion uses short opacity/transform transitions, focus parity and OS reduced-motion support; no continuous decorative renderer work.

References: https://github.com/nextlevelbuilder/ui-ux-pro-max-skill , https://motionsites.ai/ , https://reactbits.dev/components/spotlight-card . Pro Max was installed locally under .design-tools and its music-player design-system and React searches were run. MotionSites' public gallery is inspiration only; no paid assets or templates are imported. React Bits' spotlight concept informs an original lightweight hover treatment.

| Severity | Area | Finding / cause | Change | Regression risk |
| --- | --- | --- | --- | --- |
| High | Home discovery | Requests can settle out of order after switching tabs | Abort obsolete requests and gate state commits | Refresh, disable catalog, unmount |
| High | App likes | Online heart returns before database save | Use existing online upsert and track update APIs; optimistic state with rollback | Rapid clicks, unresolved stream, failed persistence |
| Medium | Artwork | A failed image permanently sets a boolean, including after source changes | Track failed source URL | Rapid track changes and broken covers |
| Medium | Home cards | Nested action key events reach outer play handler | Ignore bubbled keyboard events; native primary play buttons for discovery cards | Keyboard download vs play |
| Medium | Audio Lab | Hard-coded dark panels; diagnostics dominate initial viewport | Theme tokens, compact section selectors, expandable diagnostics | Light/OLED contrast, all controls reachable |
| Medium | Discord | Same connection error appears in amber and green; technical transport copy | Single honest status and optional details | Disconnected, disabled, request failure |
| Medium | Shell / Player | Small control targets and overly dense navigation; scrolling position carries between pages | Shared focus, larger controls, reset page scroll | Compact rail and short windows |
| Medium | Motion | Reduced-motion only follows app class, not OS preference | OS media query in addition to app preference | Existing animations |
| Low | Modules / Folders | Implementation details occupy default view | Plain copy and expandable technical detail | Manifest and storage options retained |

## Boundaries
This pass does not establish streaming speed, resolve live provider restrictions, validate hardware audio or certify Windows/Linux packaging. Those broader issues from the attachment need independent runtime evidence.
