"""Offline checks for the published static files. Uses only Python's standard library."""

import json
import re
import unittest
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit


SITE = Path(__file__).resolve().parent / "public"
HOME = "https://pi-telnyx.ryanyannelli.com/"
SOURCE = "https://github.com/yannelli/pi-telnyx"
INSTALL = "pi install git:github.com/yannelli/pi-telnyx"


class Page(HTMLParser):
    def __init__(self, filename):
        super().__init__()
        self.tags = []
        self.html = (SITE / filename).read_text(encoding="utf-8")
        self.feed(self.html)

    def handle_starttag(self, tag, attrs):
        self.tags.append((tag, dict(attrs)))

    def values(self, tag, key):
        return [attrs[key] for name, attrs in self.tags if name == tag and key in attrs]


class Delivery(unittest.TestCase):
    def setUp(self):
        self.home = Page("index.html")
        self.error = Page("404.html")

    def test_assets_and_anchors(self):
        resources = re.findall(r'url\("([^"]+)"\)', (SITE / "style.css").read_text())
        for page in (self.home, self.error):
            ids = [attrs["id"] for _, attrs in page.tags if "id" in attrs]
            self.assertEqual(len(ids), len(set(ids)))
            for tag, attrs in page.tags:
                if "src" in attrs:
                    resources.append(attrs["src"])
                if "srcset" in attrs:
                    resources.extend(item.split()[0] for item in attrs["srcset"].split(","))
                if tag == "link" and attrs["rel"] != "canonical":
                    resources.append(attrs["href"])
                if attrs.get("href", "").startswith("#"):
                    self.assertIn(attrs["href"][1:], ids)
        for path in resources:
            self.assertTrue(path.startswith("/") and not urlsplit(path).netloc, path)
            self.assertTrue((SITE / path[1:]).is_file(), path)

    def test_scripts(self):
        scripts = set(self.home.values("script", "src") + self.error.values("script", "src"))
        pending = list(scripts)
        while pending:
            source = (SITE / pending.pop().lstrip("/")).read_text()
            for path in re.findall(r'(?:from |import\()"\./([^"]+)"', source):
                if "/" + path not in scripts:
                    scripts.add("/" + path)
                    pending.append("/" + path)
        self.assertEqual(scripts, {"/" + path.name for path in SITE.glob("*.js")})

    def test_receiver_fallback(self):
        receiver, = [attrs for tag, attrs in self.home.tags
                     if tag == "img" and attrs["src"] == "/assets/receiver.webp"]
        self.assertEqual(receiver["alt"], "")
        self.assertIn("/assets/receiver-small.webp", receiver["srcset"])
        self.assertEqual(int(receiver["width"]) * 1160, int(receiver["height"]) * 1240)
        self.assertTrue(any(tag == "script" and "data-receiver" in attrs
                            for tag, attrs in self.home.tags))

    def test_discovery(self):
        meta = {a.get("property", a.get("name")): a.get("content")
                for tag, a in self.home.tags if tag == "meta"}
        canonical = [a["href"] for tag, a in self.home.tags if tag == "link" and a.get("rel") == "canonical"]
        self.assertEqual(canonical, [HOME])
        self.assertEqual(meta["og:url"], HOME)
        self.assertEqual(meta["og:image"], meta["twitter:image"])
        self.assertTrue(meta["og:image"].startswith(HOME))
        self.assertTrue((SITE / meta["og:image"][len(HOME):]).is_file())
        data = json.loads(re.search(r'<script type="application/ld\+json">(.*?)</script>',
                                    self.home.html, re.S).group(1))
        self.assertEqual(data["@type"], "SoftwareApplication")
        self.assertEqual(data["@id"], HOME + "#app")
        self.assertEqual(data["sameAs"], SOURCE)
        self.assertEqual(data["url"], HOME)
        self.assertEqual(data["installUrl"], HOME + "#quick-start")
        self.assertIn("quick-start", self.home.values("section", "id"))
        self.assertEqual(data["image"], meta["og:image"])
        sitemap = ET.parse(SITE / "sitemap.xml")
        self.assertEqual([loc.text for loc in sitemap.iterfind(".//{*}loc")], [HOME])
        self.assertIn("Sitemap: " + HOME + "sitemap.xml", (SITE / "robots.txt").read_text())

    def test_install_and_source(self):
        self.assertIn(SOURCE, self.home.values("a", "href"))
        llms = (SITE / "llms.txt").read_text()
        for anchor in re.findall(re.escape(HOME) + r"#([\w-]+)", llms):
            self.assertIn(anchor, self.home.values("section", "id"))
        for text in (self.home.html, llms):
            self.assertIn(INSTALL, text)
            self.assertIn("/telnyx", text)

    def test_no_analytics_injection(self):
        headers = (SITE / "_headers").read_text()
        self.assertRegex(headers, r"(?m)^  Cache-Control: .*\bno-transform\b")

    def test_not_found(self):
        self.assertIn("/", self.error.values("a", "href"))
        self.assertIn("noindex", self.error.values("meta", "content"))


if __name__ == "__main__":
    unittest.main()
