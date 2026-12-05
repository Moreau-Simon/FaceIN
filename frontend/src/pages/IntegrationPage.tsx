import { useMemo, useState } from "react";
import { prototypeStatus } from "../app/content";
import { pageFiles, pageUrl } from "../app/navigation";
import { CodeBlock } from "../components/ui/CodeBlock";
import { Reveal } from "../components/ui/Reveal";

const docsSearchLabel = "Rechercher dans la doc";

const endpointVerify = `curl -X POST http://localhost:8000/api/verify-token \\
  -H "Content-Type: application/json" \\
  -d '{
    "token": "<JETON_RECU_VIA_POSTMESSAGE>",
    "service_id": "novapay-demo"
  }'`;

const responseVerify = `{
  "valid": true,
  "user_id": "alice_92",
  "email": "alice@example.com",
  "service_id": "novapay-demo",
  "expires_at": 1760000000,
  "reason": null
}`;

const popupHtml = `<!doctype html>
<html lang="fr">
  <body>
    <button id="btn-facein">Se connecter avec FaceIN</button>

    <script>
      const FACEIN_CLIENT_URL = "http://localhost:3000";
      const SERVICE_ID = "novapay-demo";
      const PARTNER_API = "http://localhost:3001/api/partner";
      const faceinOrigin = new URL(FACEIN_CLIENT_URL).origin;
      let popup = null;

      document.getElementById("btn-facein").addEventListener("click", () => {
        const url = new URL(FACEIN_CLIENT_URL);
        url.searchParams.set("service", SERVICE_ID); // audience JWT
        url.searchParams.set("mode", "login");
        popup = window.open(url.toString(), "facein-auth", "popup=yes,width=520,height=760");
      });

      window.addEventListener("message", async (event) => {
        // 1) Vérifier l'origine et la fenêtre émettrice
        if (event.origin !== faceinOrigin) return;
        if (event.source !== popup) return;

        const data = event.data || {};
        if (data.type !== "FACEIN_AUTH_SUCCESS" || !data.token) return;
        if (data.service !== SERVICE_ID) return;

        // 2) Vérifier le jeton côté serveur (jamais dans le navigateur seul)
        const res = await fetch(\`\${PARTNER_API}/verify-token\`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: data.token, service_id: SERVICE_ID }),
        });
        const result = await res.json();
        if (!result.valid) throw new Error(result.reason || "Jeton invalide");

        // 3) Ouvrir votre session applicative côté serveur
        console.log("Utilisateur FaceIN vérifié :", result.user_id);
      });
    </script>
  </body>
</html>`;

const backendPy = `from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from facein_verify import verify_token

SERVICE_ID = "novapay-demo"

class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        if self.path != "/api/partner/verify-token":
            self.send_error(HTTPStatus.NOT_FOUND)
            return

        length = int(self.headers.get("Content-Length", "0"))
        body = json.loads(self.rfile.read(length).decode("utf-8"))
        token = str(body.get("token") or "")
        service_id = str(body.get("service_id") or "")

        # Refus si le navigateur demande un autre service que le vôtre
        if service_id != SERVICE_ID:
            self._json(403, {"valid": False, "reason": "service_id inattendu"})
            return

        result = verify_token(token, service_id=SERVICE_ID)
        self._json(200 if result.valid else 401, result.__dict__)

    def _json(self, status, payload):
        raw = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

HTTPServer(("0.0.0.0", 3001), Handler).serve_forever()`;

const sdkPy = `# facein_verify.py — déjà présent à la racine du dépôt FaceIN
from facein_verify import verify_token

result = verify_token(
    token="<JETON_RECU_VIA_POSTMESSAGE>",
    service_id="novapay-demo",
    api_base_url="http://localhost:8000/api",  # optionnel
)

if result.valid:
    # Le jeton est signé par FaceIN, destiné à novapay-demo,
    # non expiré, non révoqué, et l'utilisateur est autorisé.
    print("Utilisateur vérifié :", result.user_id)
else:
    print("Refus :", result.reason)`;

const adminRegistration = `# Une seule fois par partenaire, sans redéploiement.
# Le registre est lu à chaque requête depuis la table PostgreSQL "partenaires".
curl -X POST http://localhost:8000/api/admin/partners \\
  -H "Authorization: Bearer $BACKOFFICE_ADMIN_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{
    "identifiant": "maison-macaron",
    "nom": "Maison Macaron",
    "origines": ["https://b2-gp25.kevinpecro.info"],
    "actif": true
  }'

# Lister / désactiver un partenaire existant (?hard=true pour le supprimer)
curl http://localhost:8000/api/admin/partners \\
  -H "Authorization: Bearer $BACKOFFICE_ADMIN_TOKEN"
curl -X DELETE http://localhost:8000/api/admin/partners/maison-macaron \\
  -H "Authorization: Bearer $BACKOFFICE_ADMIN_TOKEN"`;

const envExample = `# .env (API FaceIN)
CORS_ALLOWED_ORIGINS=http://localhost:3000,http://localhost:3001

# .env (backend partenaire NovaPay)
FACEIN_API_URL=http://localhost:8000/api
FACEIN_SERVICE_ID=novapay-demo`;

const integrationSteps = [
  {
    id: "declare-service",
    title: "1. Déclarer votre service",
    searchTerms: "identifiant service audience registre admin partenaires origines",
    content: (
      <>
        <p>Choisissez un identifiant stable en minuscules (ex. <code>maison-macaron</code>). C’est l’audience JWT : FaceIN ne signera un jeton que pour un service déclaré et actif. L’ajout se fait <strong>en une seule requête admin</strong>, sans modifier de fichier ni redémarrer l’API :</p>
        <CodeBlock label="Administration — registre partenaires" code={adminRegistration} />
        <p>Le registre vit dans la table PostgreSQL <code>partenaires</code> (migration <code>database/migrations/003_partenaires.sql</code>). La popup lit <code>GET /api/partenaires/maison-macaron</code> pour connaître le nom du site et les origines autorisées à recevoir le jeton ; un site inconnu ou désactivé est refusé.</p>
        <CodeBlock label=".env — configuration locale" code={envExample} />
        <p className="callout callout--warn"><strong>Ne mettez jamais de secret dans le navigateur.</strong> Le frontend partenaire ne reçoit que le jeton via <code>postMessage</code> ; la décision d’ouvrir une session appartient au backend.</p>
      </>
    ),
  },
  {
    id: "open-popup",
    title: "2. Ouvrir la popup FaceIN",
    searchTerms: "window.open popup postMessage service",
    content: (
      <>
        <p>Depuis votre site, ouvrez la popup FaceIN avec <code>?service=&lt;identifiant&gt;</code>. Le jeton n’est envoyé par <code>postMessage</code> qu’aux origines déclarées pour ce site. FaceIN effectue la capture, la preuve ZKP et le liveness ; votre site ne reçoit jamais la biométrie.</p>
        <CodeBlock label="HTML / JavaScript — frontend partenaire" code={popupHtml} />
        <p className="callout callout--info"><strong>Permission caméra.</strong> Le navigateur la demande pour l’origine FaceIN dans la popup, pas pour l’origine du partenaire. Servez FaceIN en HTTPS (ou sur <code>localhost</code> en développement). Si vous intégrez FaceIN dans une <code>iframe</code> à la place, déléguez explicitement la caméra avec <code>allow="camera"</code> et autorisez son origine dans l’en-tête <code>Permissions-Policy</code>.</p>
        <p className="callout callout--info"><strong>Contrôles côté réception.</strong> Vérifiez toujours <code>event.origin === "http://localhost:3000"</code>, <code>event.source === popup</code> et <code>data.service</code> avant d’utiliser le message.</p>
      </>
    ),
  },
  {
    id: "verify-token",
    title: "3. Vérifier le jeton côté serveur",
    searchTerms: "POST verify-token backend Python service_id JWT",
    content: (
      <>
        <p>Le navigateur transmet le jeton à <em>votre</em> backend. Votre backend appelle l’API FaceIN : <code>POST /api/verify-token</code>. FaceIN vérifie la signature, l’audience <code>service_id</code>, l’expiration, la révocation et l’autorisation de l’utilisateur sur ce service.</p>
        <CodeBlock label="Python — backend partenaire" code={backendPy} />
        <p>Vous pouvez aussi utiliser le petit SDK fourni à la racine du dépôt :</p>
        <CodeBlock label="Python — facein_verify.py" code={sdkPy} />
      </>
    ),
  },
  {
    id: "api-contract",
    title: "4. Contrat API et réponse",
    searchTerms: "curl verify-token valid user_id expires_at",
    content: (
      <>
        <p>Endpoint : <code>POST /api/verify-token</code>. Corps : <code>{"{ token, service_id }"}</code>. Réponse :</p>
        <CodeBlock label="curl" code={endpointVerify} />
        <CodeBlock label="Réponse JSON" code={responseVerify} />
        <p>Équivalent au format natif de l’API : <code>POST /api/jetons/verifier</code> avec <code>{"{ token, service }"}</code>, qui renvoie <code>{"{ valide, user_id, email, expire_le }"}</code>.</p>
        <p className="callout callout--warn"><strong>Échec fermé.</strong> Si <code>valid</code> est <code>false</code>, n’ouvrez pas de session. En cas d’erreur réseau, le SDK <code>facein_verify.py</code> renvoie aussi <code>valid=false</code>.</p>
      </>
    ),
  },
];

export function IntegrationPage() {
  const [query, setQuery] = useState("");
  const filteredSteps = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase("fr");
    if (!normalizedQuery) return integrationSteps;
    return integrationSteps.filter((step) =>
      `${step.title} ${step.id} ${step.searchTerms}`.toLocaleLowerCase("fr").includes(normalizedQuery),
    );
  }, [query]);

  return (
    <div className="page-integration">
      <section className="page-hero page-hero--single grid-lines">
        <div className="container page-hero__inner">
          <div>
            <p className="lead-label">Guide d’intégration</p>
            <h1>Intégrer FaceIN : <span>le pont réel</span></h1>
            <p className="note">Le site partenaire ouvre la popup FaceIN, reçoit un jeton JWT via <code>postMessage</code>, puis le vérifie côté serveur auprès de l’API FaceIN. Le service ne reçoit jamais de biométrie.</p>
            <div className="requirements" id="requirements">
              <span><i>✓</i> API FaceIN sur <code>http://localhost:8000</code></span>
              <span><i>✓</i> Client popup sur <code>http://localhost:3000</code></span>
              <span><i>✓</i> Un backend partenaire capable d’appeler <code>/api/verify-token</code></span>
            </div>
            <p className="note">{prototypeStatus} Le flux ci-dessous correspond au code présent dans ce dépôt (<code>partner-demo/</code>, <code>client_api/</code>, <code>api/routes/verify.py</code>, <code>facein_verify.py</code>).</p>
          </div>
        </div>
      </section>

      <section className="container section-padding">
        <div className="docs-layout">
          <aside className="docs-sidebar">
            <label htmlFor="docs-search">{docsSearchLabel}</label>
            <input id="docs-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
            <nav aria-label="Sommaire de l’intégration">
              <h2>Démarrer</h2><a href="#overview">Vue d’ensemble</a><a href="#requirements">Avant de commencer</a>
              <h2>Intégration</h2>
              {integrationSteps.map((step) => <a key={step.id} href={`#${step.id}`}>{step.title.replace(/^\d+\.\s/, "")}</a>)}
              <h2>Ressources</h2><a href="#resources">Démo partenaire</a><a href={pageUrl(pageFiles.howItWorks)}>Fonctionnement</a>
            </nav>
          </aside>
          <div className="docs-content">
            <div id="overview" className="docs-intro">
              <p className="lead-label">Vue d’ensemble</p>
              <h2>Le contrat du pont</h2>
              <p><strong>Frontend partenaire</strong> : ouvre la popup FaceIN et reçoit <code>{"{ type: \"FACEIN_AUTH_SUCCESS\", token, user_id, service }"}</code>. <strong>Backend partenaire</strong> : appelle <code>POST /api/verify-token</code> avec <code>token</code> et <code>service_id</code>. <strong>API FaceIN</strong> : valide la signature JWT, l’audience, l’expiration, la révocation et l’autorisation du service, puis renvoie <code>{"{ valid, user_id, ... }"}</code>.</p>
            </div>
            {filteredSteps.length === 0 ? (
              <p className="empty-state" role="status">Aucune étape ne correspond à « {query} ».</p>
            ) : filteredSteps.map((step, index) => (
              <Reveal className="docs-step" key={step.id} id={step.id} delay={index * 0.035}>
                <span className="docs-step__number">{step.title.slice(0, 1)}</span>
                <div><h2>{step.title.replace(/^\d+\.\s/, "")}</h2>{step.content}</div>
              </Reveal>
            ))}
            <Reveal className="docs-next-step" id="resources">
              <span className="lead-label">Tester le pont</span>
              <h2>Lancer la démo NovaPay</h2>
              <p>Le dépôt inclut un site partenaire fonctionnel : <code>partner-demo/</code>. Il ouvre <code>client_api</code>, reçoit le jeton et le vérifie via son backend Python.</p>
              <CodeBlock label="Terminal" code={`docker compose up -d --build\n# API : http://localhost:8000\n# Popup FaceIN : http://localhost:3000\n# Partenaire NovaPay : http://localhost:3001`} />
              <a className="button button-primary" href={pageUrl(pageFiles.demo, "partenaire")}>Voir la console partenaire <span className="button-arrow" aria-hidden="true" /></a>
              <p className="note">En local sans Docker, lancez aussi <code>python partner-demo/server.py</code> (port 3001) après avoir démarré l’API.</p>
            </Reveal>
          </div>
        </div>
      </section>
    </div>
  );
}
