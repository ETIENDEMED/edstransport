"""Submit the real website form with a synthetic Firebase emulator session."""
import hashlib
import os
import unittest
from urllib.request import urlopen
from uuid import uuid4

from playwright.sync_api import expect
from web import BrowserCase

SDK = "https://www.gstatic.com/firebasejs/11.10.0/"
HASHES = {
    "app": "4d9abd3498468cf6a2d8d9c88f466da0a70ceec578bd15e9607fa0fb66f5eeef",
    "auth": "5eea4f1cb34b394f5fce7d2f5be6ad35997713456bd283e55c372b5fe889dace",
    "firestore": "7ce152a02ebc911c925ca120cb75482a8f810215e776717fb3b530cdac04a550",
}


class Booking(BrowserCase):
    def test_persisted_request(self):
        self.assertEqual(os.environ.get("GCLOUD_PROJECT"), "demo-eds-staging")
        page = self.page
        for module, digest in HASHES.items():
            url = SDK + "firebase-" + module + ".js"
            with urlopen(url, timeout=30) as response:
                source = response.read()
            self.assertEqual(hashlib.sha256(source).hexdigest(), digest)
            page.route(url, lambda route, request, data=source: route.fulfill(
                body=data, content_type="application/javascript",
                headers={"Access-Control-Allow-Origin": "*"}))
        for port in (9099, 8180):
            page.route(f"http://127.0.0.1:{port}/**", lambda r: r.continue_())
        # This module exists only inside the test browser. Never publish it.
        page.route("**/config.js", lambda r: r.fulfill(
            content_type="application/javascript", body="""
            import {initializeApp} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
            import * as auth from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
            import * as db from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';
            export const firebaseConfig = {projectId:'demo-eds-staging',apiKey:'demo',appId:'demo'};
            const app = initializeApp(firebaseConfig);
            const account = auth.getAuth(app);
            auth.connectAuthEmulator(account, 'http://127.0.0.1:9099', {disableWarnings:true});
            const store = db.getFirestore(app);
            db.connectFirestoreEmulator(store, '127.0.0.1', 8180);
            window.register = async id => {
              const result = await auth.createUserWithEmailAndPassword(account,id+'@example.test',id);
              return result.user.uid;
            };
            window.readTrip = async id => {
              await account.authStateReady();
              const doc = await db.getDocFromServer(db.doc(store,'trips',id));
              const {customerId,pickup,destination,status} = doc.data();
              return {customerId,pickup,destination,status};
            };
            """))
        page.goto("/book/")
        uid = page.evaluate("id => window.register(id)", str(uuid4()))
        page.fill("[name=pickup]", "Test pickup")
        page.fill("[name=destination]", "Test destination")
        page.click("#booking [type=submit]")
        status = page.locator("#booking .status")
        expect(status).to_contain_text("Request submitted.", timeout=15000)
        ref = status.locator("a").get_attribute("href").split("ref=")[1]
        page.reload()
        self.assertEqual(page.evaluate("id => window.readTrip(id)", ref), {
            "customerId": uid, "pickup": "Test pickup",
            "destination": "Test destination", "status": "requested"})


if __name__ == "__main__":
    unittest.main()
