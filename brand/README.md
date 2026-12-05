# Brand

| File                                     | Use                                                                                          |
| ---------------------------------------- | -------------------------------------------------------------------------------------------- |
| `modfactory-mark.svg`                    | The **MF** mark (ModFactory). `fill="currentColor"`, so it takes the surrounding text color. |
| `modcap-mark.svg`                        | The **MC** mark (ModCap). Same treatment.                                                    |
| `modfactory-icon.svg`, `modcap-icon.svg` | App icons: white mark on a rounded `#17181a` square. Generated.                              |

The marks were traced from the original artwork (PSD/PNG, kept outside the repo). When the artwork changes, re-trace the marks, then regenerate everything else:

```bash
node brand/build.mjs   # needs ImageMagick
```

That writes the console favicon and apple-touch icon, plus ModCap's 16/32/48/128 toolbar icons. The console's `<Logo />` component inlines the MF mark path; update it when the mark changes.
