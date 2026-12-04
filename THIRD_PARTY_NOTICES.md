# Third-Party Notices

This project (`markitdown-gui`) is an independent, unofficial local web GUI wrapper built on top of [Microsoft MarkItDown](https://github.com/microsoft/markitdown). It is **not** affiliated with, endorsed by, or sponsored by Microsoft Corporation.

All third-party libraries and components remain the property of their respective copyright holders and are governed by their own licenses.

---

## Core Upstream Dependency

### Microsoft MarkItDown
- **Repository:** https://github.com/microsoft/markitdown
- **Copyright:** Copyright (c) Microsoft Corporation
- **License:** MIT License

---

## Backend Dependencies

| Package | License | Repository / Homepage |
| --- | --- | --- |
| FastAPI | MIT | https://github.com/fastapi/fastapi |
| Uvicorn | BSD-3-Clause | https://github.com/encode/uvicorn |
| python-multipart | Apache-2.0 | https://github.com/Kludex/python-multipart |

---

## Frontend Dependencies

| Package | License | Repository / Homepage |
| --- | --- | --- |
| React & React DOM | MIT | https://github.com/facebook/react |
| Vite | MIT | https://github.com/vitejs/vite |
| react-markdown | MIT | https://github.com/remarkjs/react-markdown |
| remark-gfm | MIT | https://github.com/remarkjs/remark-gfm |
| remark-math | MIT | https://github.com/remarkjs/remark-math |
| rehype-katex | MIT | https://github.com/remarkjs/remark-math |
| rehype-highlight | MIT | https://github.com/rehypejs/rehype-highlight |
| KaTeX | MIT | https://github.com/KaTeX/KaTeX |
| highlight.js | BSD-3-Clause | https://github.com/highlightjs/highlight.js |
| lucide-react | ISC | https://github.com/lucide-icons/lucide |

---

## Note on Transitive Dependencies

Installing this project via `pip`, `uv`, `pnpm`, or `npm` also installs transitive dependencies required by the packages listed above (including optional document converters used by MarkItDown). Please refer to each package's distribution metadata for full license texts.
