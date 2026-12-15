import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("moved", Path(__file__).parents[1] / "scripts/configure-moved-redirects.py")
moved = importlib.util.module_from_spec(spec)
spec.loader.exec_module(moved)

GOOD = {"version": 1, "siteId": "metho", "redirects": [
    {"from": "/news/1a0845cf52336b3fca63284a08f5587b/", "to": "https://help.scholay.com/news/moved-1a0845cf52336b3fca63284a08f5587b/"},
    {"from": "/en/news/1a0845cf52336b3fca63284a08f5587b/", "to": "https://help.scholay.com/en/news/moved-1a0845cf52336b3fca63284a08f5587b/"},
]}


def fixture(root, config, site_snippet="location ^~ /news/ { root /opt/x; }\n"):
    etc, snippets = root / "etc", root / "snippets"
    (etc / "metho").mkdir(parents=True)
    snippets.mkdir()
    (etc / "metho/site.json").write_text(json.dumps({"origin": "https://metho.scholay.com"}))
    (etc / "metho/moved-redirects.json").write_text(json.dumps(config))
    if site_snippet is not None:
        (snippets / "scholay-site-metho.conf").write_text(site_snippet)
    return etc, snippets


class MovedRedirectsTest(unittest.TestCase):
    def test_valid_list_renders_exact_redirects_for_each_url_form(self):
        text = moved.render("metho", moved.validate(GOOD, "metho", "metho.scholay.com"))
        target = "https://help.scholay.com/news/moved-1a0845cf52336b3fca63284a08f5587b/"
        for path in ("/news/1a0845cf52336b3fca63284a08f5587b/", "/news/1a0845cf52336b3fca63284a08f5587b",
                     "/news/1a0845cf52336b3fca63284a08f5587b/index.html"):
            self.assertIn("location = " + path + " { return 301 " + target + "; }", text)
        self.assertEqual(text.count("return 301"), 6)

    def test_unsafe_or_ambiguous_entries_are_refused(self):
        bad_entries = [
            {"from": "/news/x y/", "to": "https://help.scholay.com/news/abc/"},
            {"from": "/about/", "to": "https://help.scholay.com/news/abc/"},
            {"from": "/news/abc/", "to": "http://help.scholay.com/news/abc/"},
            {"from": "/news/abc/", "to": "https://help.scholay.com/news/abc/;return 200"},
            {"from": "/news/abc/", "to": "https://help.scholay.com/news/abc/?a=1"},
            {"from": "/news/abc/", "to": "https://metho.scholay.com/news/def/"},
            {"from": "/news/abc/", "to": "https://help.scholay.com/news/abc/", "note": "x"},
        ]
        for entry in bad_entries:
            with self.subTest(entry=entry), self.assertRaises(ValueError):
                moved.validate({"version": 1, "siteId": "metho", "redirects": [entry]}, "metho", "metho.scholay.com")
        twice = {"version": 1, "siteId": "metho", "redirects": [GOOD["redirects"][0]] * 2}
        with self.assertRaises(ValueError):
            moved.validate(twice, "metho", "metho.scholay.com")
        with self.assertRaises(ValueError):
            moved.validate({**GOOD, "siteId": "enter"}, "metho", "metho.scholay.com")

    def test_install_includes_the_snippet_once_and_reloads(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            etc, snippets = fixture(root, GOOD)
            calls = []
            run = lambda cmd, **kw: calls.append(cmd)
            for _ in range(2):
                result = moved.install("metho", etc=etc, snippets=snippets, backups=root / "backups", run=run)
            self.assertEqual(result["redirects"], 2)
            site = (snippets / "scholay-site-metho.conf").read_text()
            self.assertEqual(site.count("include " + str(snippets / "scholay-moved-metho.conf") + ";"), 1)
            self.assertIn("return 301", (snippets / "scholay-moved-metho.conf").read_text())
            self.assertEqual(calls.count(["systemctl", "reload", "nginx"]), 2)

    def test_router_glob_include_is_not_duplicated(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            etc, snippets = fixture(root, GOOD, "include " + str(root / "snippets/scholay-moved-metho*.conf") + ";\n")
            moved.install("metho", etc=etc, snippets=snippets, backups=root / "backups", run=lambda *a, **k: None)
            self.assertNotIn("scholay-moved-metho.conf;", (snippets / "scholay-site-metho.conf").read_text())

    def test_failed_nginx_test_restores_both_files(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            etc, snippets = fixture(root, GOOD)
            before = (snippets / "scholay-site-metho.conf").read_text()
            def fail(cmd, **kw):
                if cmd[:2] == ["nginx", "-t"]:
                    raise subprocess.CalledProcessError(1, cmd)
            with self.assertRaises(subprocess.CalledProcessError):
                moved.install("metho", etc=etc, snippets=snippets, backups=root / "backups", run=fail)
            self.assertEqual((snippets / "scholay-site-metho.conf").read_text(), before)
            self.assertFalse((snippets / "scholay-moved-metho.conf").exists())

    def test_router_keeps_the_moved_include(self):
        router = (Path(__file__).parents[1] / "scripts/configure-site-router.py").read_text()
        self.assertIn("include /etc/nginx/snippets/scholay-moved-{site_id}*.conf;", router)


    def test_router_caches_hashed_pictures_for_a_year(self):
        import ast, re
        source = (Path(__file__).parents[1] / "scripts/configure-site-router.py").read_text()
        self.assertIn("content+=media_location(base)", source)
        self.assertNotIn("'article-media','about'", source)
        function = next(node for node in ast.parse(source).body
                        if isinstance(node, ast.FunctionDef) and node.name == "media_location")
        scope = {}
        exec(compile(ast.Module([function], []), "configure-site-router.py", "exec"), scope)
        block = scope["media_location"]("/opt/scholay-sites/metho")
        self.assertTrue(block.startswith("location ^~ /article-media/ { root /opt/scholay-sites/metho/web/current;"))
        self.assertIn('add_header Cache-Control "no-cache";', block)
        self.assertEqual(block.count("{"), block.count("}"))
        pattern = re.search(r'location ~ "([^"]+)"', block).group(1)
        self.assertIn('Cache-Control "public, max-age=31536000, immutable"', block)
        h = "a" * 64
        for name in [h + ".png", h + ".jpg", h + ".webp", h + ".w1600q82.webp", h + ".w640q78.webp"]:
            self.assertRegex("/article-media/" + name, pattern)
        for name in ["cover.png", h + ".svg", h[:-1] + ".png", h + ".png/x", "x/" + h + ".png"]:
            self.assertNotRegex("/article-media/" + name, pattern)

    def test_router_keeps_includes_added_after_it(self):
        import ast
        source = (Path(__file__).parents[1] / "scripts/configure-site-router.py").read_text()
        self.assertIn("content+=kept_includes(pathlib.Path(snippet).read_text(),site_id)", source)
        function = next(node for node in ast.parse(source).body
                        if isinstance(node, ast.FunctionDef) and node.name == "kept_includes")
        scope = {"re": __import__("re")}
        exec(compile(ast.Module([function], []), "configure-site-router.py", "exec"), scope)
        previous = (
            "location ^~ /archive/ { root /opt/x; }\n"
            "include /etc/nginx/snippets/scholay-moved-metho*.conf;\n"
            "include /etc/nginx/snippets/scholay-community-metho.conf;\n"
            "  include /etc/nginx/snippets/rssd-guestbook-metho.conf;\n"
            "include /etc/nginx/snippets/scholay-moved-metho.conf;\n"
            "include /etc/nginx/snippets/rssd-home-metho.conf;\n"
            "include /etc/nginx/snippets/rssd-home-metho.conf;\n"
            "include /etc/nginx/snippets/rssd-guestbook-methodology.conf;\n"
            "include /etc/nginx/other/rssd-ai-metho.conf;\n"
            "# include /etc/nginx/snippets/rssd-ai-metho.conf;\n"
        )
        self.assertEqual(scope["kept_includes"](previous, "metho"), (
            "include /etc/nginx/snippets/scholay-community-metho.conf;\n"
            "include /etc/nginx/snippets/rssd-guestbook-metho.conf;\n"
            "include /etc/nginx/snippets/rssd-home-metho.conf;\n"
        ))
        self.assertEqual(scope["kept_includes"]("location / { }\n", "metho"), "")

if __name__ == "__main__":
    unittest.main()
