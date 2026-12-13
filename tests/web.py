import os
import unittest
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import sync_playwright, expect


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


class BrowserCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = Path(__file__).resolve().parents[1] / "website"
        server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=root))
        Thread(target=server.serve_forever, daemon=True).start()
        cls.addClassCleanup(server.server_close)
        cls.addClassCleanup(server.shutdown)
        cls.origin = f"http://127.0.0.1:{server.server_port}"
        pw = sync_playwright().start()
        cls.addClassCleanup(pw.stop)
        cls.browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM"))
        cls.addClassCleanup(cls.browser.close)

    def setUp(self):
        self.page = self.browser.new_page(base_url=self.origin)
        self.addCleanup(self.page.close)
        self.errors = []
        self.page.on("pageerror", lambda error: self.errors.append(str(error)))
        self.page.route("**/*", lambda r: r.continue_() if r.request.url.startswith(
            self.origin + "/") else r.abort())
        self.page.route("**/config.js*", lambda r: r.fulfill(
            content_type="application/javascript", body="export const firebaseConfig = null;"))
        self.service = self.page.locator("#booking select")
        self.time = self.page.locator('[name=scheduledAt]')

    def tearDown(self):
        self.assertEqual(self.errors, [])


class Website(BrowserCase):
    def test_service_links(self):
        for path, service in [("/airport/", "Airport ride"), ("/medical/", "Medical ride"),
                              ("/book/?service=scheduled", "Scheduled ride"),
                              ("/grocery/", "Grocery delivery")]:
            with self.subTest(path=path):
                self.page.goto(path)
                expect(self.service).to_have_value(service)
                self.assertEqual(self.time.is_visible(), service.endswith("ride"))
                self.assertEqual(self.time.evaluate("el => el.required"), service.endswith("ride"))

    def test_category_switch(self):
        self.page.goto("/book/?service=scheduled")
        self.page.click('[data-category=delivery]')
        expect(self.time).to_be_hidden()
        expect(self.page.locator("#ride-postal")).to_be_hidden()
        self.assertFalse(self.time.evaluate("el => el.required"))
        self.page.click('[data-category=ride]')
        expect(self.service).to_have_value("Local ride")
        expect(self.page.locator("#ride-postal")).to_be_visible()

    def submit(self, message):
        self.page.click("#booking [type=submit]")
        expect(self.page.locator("#booking .status")).to_have_text(message)

    def test_booking_validation(self):
        self.page.goto("/book/")
        self.page.fill("[name=pickup]", "   ")
        self.page.fill("[name=destination]", "Main St")
        self.submit("Enter a pickup address and a destination.")
        self.page.fill("[name=pickup]", "First Ave")
        self.page.fill("[name=pickupPostal]", "K1A 0B1")
        self.submit("Enter a valid Alberta postal code for pickup.")
        self.page.fill("[name=pickupPostal]", "t4n 1a1")
        self.submit("Online booking is currently unavailable.")
        self.service.select_option("Scheduled ride")
        self.time.fill("2024-03-10T02:30")
        self.submit("Choose a valid Alberta pickup time.")
        self.time.fill("2024-03-10T12:30")
        self.submit("Choose a pickup time in the future.")

    def test_contact(self):
        self.page.goto("/contact/")
        for field, value in dict(name="Test", email="test@example.org", message="   ").items():
            self.page.fill(f"#contact [name={field}]", value)
        self.page.click("#contact [type=submit]")
        expect(self.page.locator("#contact .status")).to_have_text(
            "Enter your name, email address and message.")


if __name__ == "__main__":
    unittest.main()
