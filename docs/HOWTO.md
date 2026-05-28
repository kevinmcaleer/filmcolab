# How to Build the Sphinx Docs

## Prerequisites

```bash
# Using uv (recommended on this system)
/home/arduino/.local/bin/uv pip install --python /home/arduino/sphinx-env/bin/python \
    sphinx sphinx-rtd-theme sphinxcontrib-httpdomain
```

Or with pip in any virtualenv:
```bash
pip install sphinx sphinx-rtd-theme sphinxcontrib-httpdomain
```

## Build HTML docs

```bash
cd /home/arduino/filmcolab-docs-sphinx/docs
SPHINXBUILD=/home/arduino/sphinx-env/bin/sphinx-build make html
```

## View the docs

Open in browser:
```
/home/arduino/filmcolab-docs-sphinx/docs/_build/html/index.html
```

Or serve locally:
```bash
python3 -m http.server 8080 --directory /home/arduino/filmcolab-docs-sphinx/docs/_build/html
# Then open: http://localhost:8080
```

## Auto-rebuild on changes (optional)

```bash
/home/arduino/sphinx-env/bin/pip install sphinx-autobuild
/home/arduino/sphinx-env/bin/sphinx-autobuild \
    /home/arduino/filmcolab-docs-sphinx/docs \
    /home/arduino/filmcolab-docs-sphinx/docs/_build/html
```

## Rebuild after code changes

```bash
cd /home/arduino/filmcolab-docs-sphinx/docs
SPHINXBUILD=/home/arduino/sphinx-env/bin/sphinx-build make clean html
```

## Push the docs branch

```bash
cd /home/arduino/filmcolab-docs-sphinx
git add docs/
git commit -m "docs: add sphinx documentation setup"
git push origin docs/sphinx
```

## Notes

- The Sphinx virtualenv lives at `/home/arduino/sphinx-env`
- Docs source is at `/home/arduino/filmcolab-docs-sphinx/docs/`
- Built HTML output goes to `/home/arduino/filmcolab-docs-sphinx/docs/_build/html/`
- Module autodoc files live in `docs/modules/` (models.rst, api.rst, services.rst)
- conf.py adds `../` and `../../` to sys.path so autodoc can find the `app` package
