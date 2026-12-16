import { useMemo, useState } from "react";
import { pageFiles, pageUrl } from "../app/navigation";
import { CodeBlock } from "../components/ui/CodeBlock";
import { Reveal } from "../components/ui/Reveal";
import { PageRibbons } from "../components/visuals/PageRibbons";

const docsSearchLabel = "Rechercher dans la doc";

const endpointVerify = `curl -X POST https://facein.example/api/verify-token \\
  -H "Content-Type: application/json" \\
  -d '{
    "token": "<JETON_RECU_VIA_POSTMESSAGE>",
    "service_id": "votre-service"
  }'`;

const responseVerify = `{
  "valid": true,
  "user_id": "alice_92",
  "email": "alice@example.com",
  "service_id": "votre-service",
  "expires_at": 1760000000,
  "reason": null
}`;

const redirectHtml = `<!doctype html>
<html lang="fr">
  <body>
    <button id="btn-facein">Se connecter avec FaceIN</button>

    <script>
      const FACEIN_CONNEXION_URL = "https://facein.example/connexion";
      const SERVICE_ID = "votre-service";
      const PARTNER_API = "/api/partner"; // votre backend

      // 1) Aller sur la page FaceIN, avec l'adresse de retour et une valeur aléatoire
      document.getElementById("btn-facein").addEventListener("click", () => {
        const etat = crypto.randomUUID();
        sessionStorage.setItem("facein:etat", etat);
        const url = new URL(FACEIN_CONNEXION_URL);
        url.searchParams.set("service", SERVICE_ID); // audience JWT
        url.searchParams.set("mode", "login");
        url.searchParams.set("retour", location.origin + location.pathname);
        url.searchParams.set("etat", etat);
        location.assign(url.toString());
      });

      // 2) Au retour, lire le jeton dans le fragment (#) puis l'effacer
      const reponse = new URLSearchParams(location.hash.slice(1));
      const token = reponse.get("facein_token");
      if (token) {
        history.replaceState(null, "", location.pathname + location.search);
        const etat = sessionStorage.getItem("facein:etat");
        sessionStorage.removeItem("facein:etat");
        if (etat && reponse.get("etat") === etat && reponse.get("service") === SERVICE_ID) {
          // 3) Vérifier le jeton côté serveur (jamais dans le navigateur seul)
          fetch(\`\${PARTNER_API}/verify-token\`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token, service_id: SERVICE_ID }),
          })
            .then((res) => res.json())
            .then((result) => {
              if (!result.valid) throw new Error(result.reason || "Jeton invalide");
              // 4) Ouvrir votre session applicative côté serveur
              console.log("Utilisateur FaceIN vérifié :", result.user_id);
            });
        }
      }
    </script>
  </body>
</html>`;

const backendPy = `from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from facein_verify import verify_token

SERVICE_ID = "votre-service"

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

const sdkPy = `from facein_verify import verify_token

result = verify_token(
    token="<JETON_RECU_VIA_POSTMESSAGE>",
    service_id="votre-service",
    api_base_url="https://facein.example/api",  # optionnel
)

if result.valid:
    # Le jeton est signé par FaceIN, destiné à votre-service,
    # non expiré, non révoqué, et l'utilisateur est autorisé.
    print("Utilisateur vérifié :", result.user_id)
else:
    print("Refus :", result.reason)`;

const envExample = `# Configuration de votre backend
FACEIN_API_URL=https://facein.example/api
FACEIN_SERVICE_ID=votre-service`;

const integrationSteps = [
  {
    id: "declarer-le-service",
    title: "1. Déclarer votre service",
    searchTerms: "identifiant service audience partenaires origines configuration",
    content: (
      <>
        <p><a href={pageUrl(pageFiles.contact)}>Contactez l’équipe FaceIN</a> pour déclarer votre service. Vous recevez un identifiant stable en minuscules (ex. <code>votre-service</code>) : c’est l’audience du jeton. FaceIN ne signe un jeton que pour un service déclaré et actif.</p>
        <p>Indiquez-nous aussi les origines de votre site (ex. <code>https://votre-site.example</code>) : le jeton n’est transmis qu’à elles. Un site inconnu ou désactivé est refusé.</p>
        <CodeBlock label="Configuration de votre backend" code={envExample} />
        <p className="callout callout--warn"><strong>Ne mettez jamais de secret dans le navigateur.</strong> Le frontend partenaire ne reçoit que le jeton, au retour de FaceIN ; la décision d’ouvrir une session appartient au backend.</p>
      </>
    ),
  },
  {
    id: "redirection",
    title: "2. Rediriger vers FaceIN",
    searchTerms: "redirection retour etat fragment service connexion",
    content: (
      <>
        <p>Depuis votre site, envoyez le visiteur sur la page Connexion de FaceIN avec <code>?service=&lt;identifiant&gt;</code>, <code>?retour=&lt;adresse de votre page&gt;</code> et <code>?etat=&lt;valeur aléatoire&gt;</code>. FaceIN effectue la capture, la preuve ZKP et le liveness, puis revient sur <code>retour</code> avec le jeton dans le fragment : <code>#facein_token=…&amp;user_id=…&amp;service=…&amp;etat=…</code>. Votre site ne reçoit jamais la biométrie.</p>
        <CodeBlock label="HTML / JavaScript - frontend partenaire" code={redirectHtml} />
        <p className="callout callout--info"><strong>Adresse de retour.</strong> FaceIN ne revient que vers une origine déclarée pour votre service ; sinon, le visiteur reste sur FaceIN. Le jeton voyage dans le fragment (<code>#</code>), qui n’est ni envoyé aux serveurs ni recopié dans l’en-tête <code>Referer</code>. La caméra est demandée pour l’origine FaceIN, pas pour la vôtre.</p>
        <p className="callout callout--info"><strong>Contrôles au retour.</strong> Comparez toujours <code>etat</code> à la valeur gardée avant la redirection et <code>service</code> à votre identifiant, effacez le fragment de la barre d’adresse, puis faites vérifier le jeton par votre backend.</p>
      </>
    ),
  },
  {
    id: "verifier-le-jeton",
    title: "3. Vérifier le jeton côté serveur",
    searchTerms: "POST verify-token backend Python service_id JWT",
    content: (
      <>
        <p>Le navigateur transmet le jeton à <em>votre</em> backend. Votre backend appelle l’API FaceIN : <code>POST /api/verify-token</code>. FaceIN vérifie la signature, l’audience <code>service_id</code>, l’expiration, la révocation et l’autorisation de l’utilisateur sur ce service.</p>
        <CodeBlock label="Python - backend partenaire" code={backendPy} />
        <p>Vous pouvez aussi utiliser le module Python <code>facein_verify</code>, sans dépendance externe :</p>
        <CodeBlock label="Python - facein_verify.py" code={sdkPy} />
      </>
    ),
  },
  {
    id: "contrat-api",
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
      <section className="page-hero page-hero--single page-hero--ribbons grid-lines">
        <PageRibbons variant="integrate" />
        <div className="container page-hero__inner">
          <div>
                        <h1>Intégrer FaceIN <span>en trois étapes</span></h1>
            <p className="note">Le site partenaire redirige le visiteur vers FaceIN, récupère un jeton JWT à son retour, puis le vérifie côté serveur auprès de l’API FaceIN. Le service ne reçoit jamais de biométrie.</p>
            <div className="requirements" id="prerequis">
              <span><i>✓</i> Un identifiant de service fourni par FaceIN</span>
              <span><i>✓</i> Un site servi en HTTPS</span>
              <span><i>✓</i> Un backend capable d’appeler <code>/api/verify-token</code></span>
            </div>
          </div>
        </div>
      </section>

      <section className="container section-padding">
        <div className="docs-layout">
          <aside className="docs-sidebar">
            <label htmlFor="docs-search">{docsSearchLabel}</label>
            <input id="docs-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
            <nav aria-label="Sommaire de l’intégration">
              <h2>Démarrer</h2><a href={pageUrl(pageFiles.integration, "vue-ensemble")}>Vue d’ensemble</a><a href={pageUrl(pageFiles.integration, "prerequis")}>Avant de commencer</a>
              <h2>Intégration</h2>
              {integrationSteps.map((step) => <a key={step.id} href={pageUrl(pageFiles.integration, step.id)}>{step.title.replace(/^\d+\.\s/, "")}</a>)}
              <h2>Aller plus loin</h2><a href={pageUrl(pageFiles.integration, "ressources")}>Espace partenaire</a>
            </nav>
          </aside>
          <div className="docs-content">
            <div id="vue-ensemble" className="docs-intro">
              <h2>Vue d’ensemble : le principe</h2>
              <p><strong>Frontend partenaire</strong> : redirige vers FaceIN et reçoit au retour <code>{"#facein_token=…&user_id=…&service=…&etat=…"}</code>. <strong>Backend partenaire</strong> : appelle <code>POST /api/verify-token</code> avec <code>token</code> et <code>service_id</code>. <strong>API FaceIN</strong> : valide la signature JWT, l’audience, l’expiration, la révocation et l’autorisation du service, puis renvoie <code>{"{ valid, user_id, ... }"}</code>.</p>
            </div>
            {filteredSteps.length === 0 ? (
              <p className="empty-state" role="status">Aucune étape ne correspond à « {query} ».</p>
            ) : filteredSteps.map((step, index) => (
              <Reveal className="docs-step" key={step.id} id={step.id} delay={index * 0.035}>
                <span className="docs-step__number">{step.title.slice(0, 1)}</span>
                <div><h2>{step.title.replace(/^\d+\.\s/, "")}</h2>{step.content}</div>
              </Reveal>
            ))}
            <Reveal className="docs-next-step" id="ressources">
                            <h2>Voir l’espace partenaire</h2>
              <p>Découvrez en démonstration le tableau de bord d’un service partenaire et la configuration de son bouton FaceIN.</p>
              <a className="button button-primary" href={pageUrl(pageFiles.demo, "partenaire")}>Voir l’espace partenaire <span className="button-arrow" aria-hidden="true" /></a>
            </Reveal>
          </div>
        </div>
      </section>
    </div>
  );
}
