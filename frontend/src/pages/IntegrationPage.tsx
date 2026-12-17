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
  "email_verifie": true,
  "service_id": "votre-service",
  "expires_at": 1760000000,
  "reason": null
}`;

const popupPhp = `<?php
// facein-connexion.php - page qui ouvre la fenêtre FaceIN
session_start();

$clientUrl = getenv('FACEIN_CLIENT_URL') ?: 'https://facein.example/popup/';
$serviceId = getenv('FACEIN_SERVICE_ID') ?: 'votre-service';

// 1) Valeur anti-CSRF, gardée en session et renvoyée avec le jeton
$state = bin2hex(random_bytes(32));
$_SESSION['facein_state'] = ['value' => $state, 'created_at' => time()];

// Origine exacte de la fenêtre FaceIN (schéma + hôte + port)
$p = parse_url($clientUrl);
$origineFacein = $p['scheme'] . '://' . $p['host'] . (isset($p['port']) ? ':' . $p['port'] : '');
?>
<button type="button" id="btn-facein">Continuer avec FaceIN</button>

<form id="facein-callback" action="/facein-callback.php" method="POST" hidden>
  <input type="hidden" name="state" value="<?= htmlspecialchars($state) ?>">
  <input type="hidden" name="token" value="">
</form>

<script>
(function () {
  var FACEIN_CLIENT_URL = <?= json_encode($clientUrl, JSON_UNESCAPED_SLASHES) ?>;
  var FACEIN_ORIGIN = <?= json_encode($origineFacein, JSON_UNESCAPED_SLASHES) ?>;
  var SERVICE_ID = <?= json_encode($serviceId) ?>;
  var popup = null;

  // 2) Ouvrir la fenêtre FaceIN avec l'identifiant du service
  document.getElementById('btn-facein').addEventListener('click', function () {
    var url = new URL(FACEIN_CLIENT_URL);
    url.searchParams.set('service', SERVICE_ID);
    popup = window.open(url.toString(), 'facein-auth', 'popup=yes,width=520,height=760');
  });

  // 3) Accepter le jeton uniquement de la fenêtre FaceIN ouverte ici
  window.addEventListener('message', function (event) {
    if (event.origin !== FACEIN_ORIGIN) return;
    if (!popup || event.source !== popup) return;
    var data = event.data || {};
    if (data.type !== 'FACEIN_AUTH_SUCCESS' || data.service !== SERVICE_ID) return;
    if (typeof data.token !== 'string') return;

    // 4) Aucune session ouverte dans le navigateur : le serveur décide
    var form = document.getElementById('facein-callback');
    form.token.value = data.token;
    form.submit();
  });
})();
</script>`;

const callbackPhp = `<?php
// facein-callback.php - vérifie le jeton auprès de FaceIN, puis ouvre la session
session_start();

const FACEIN_STATE_TTL = 600; // secondes
$apiUrl    = rtrim(getenv('FACEIN_API_URL') ?: 'https://facein.example', '/');
$serviceId = getenv('FACEIN_SERVICE_ID') ?: 'votre-service';

function refuser(string $message): void {
    http_response_code(401);
    exit($message);
}

// 1) Valeur anti-CSRF : à usage unique et limitée dans le temps
$state = $_SESSION['facein_state'] ?? null;
unset($_SESSION['facein_state']);
if (!is_array($state)
    || !hash_equals($state['value'], (string) ($_POST['state'] ?? ''))
    || time() - $state['created_at'] > FACEIN_STATE_TTL) {
    refuser('Session expirée, recommencez.');
}

// 2) Vérification de serveur à serveur, en échec fermé
$token = (string) ($_POST['token'] ?? '');
$ch = curl_init($apiUrl . '/api/verify-token');
curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_POST           => true,
    CURLOPT_TIMEOUT        => 10,
    CURLOPT_HTTPHEADER     => ['Content-Type: application/json'],
    CURLOPT_POSTFIELDS     => json_encode(['token' => $token, 'service_id' => $serviceId]),
]);
$reponse = curl_exec($ch);
$code = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);

$resultat = ($reponse !== false && $code < 400) ? json_decode($reponse, true) : null;
if (!is_array($resultat)
    || ($resultat['valid'] ?? false) !== true
    || ($resultat['service_id'] ?? '') !== $serviceId) {
    refuser('Connexion FaceIN refusée.');
}

// 3) Session de votre site, liée à l'identifiant FaceIN (jamais à l'e-mail seul)
session_regenerate_id(true);
$_SESSION['facein_user_id'] = $resultat['user_id'];
header('Location: /');
exit;`;

const sdkPy = `from facein_verify import verify_token

result = verify_token(
    token="<JETON_RECU_VIA_POSTMESSAGE>",
    service_id="votre-service",
    api_base_url="https://facein.example/api",  # optionnel, avec /api
)

if result.valid:
    # Le jeton est signé par FaceIN, destiné à votre-service,
    # non expiré, non révoqué, et l'utilisateur est autorisé.
    print("Utilisateur vérifié :", result.user_id)
else:
    print("Refus :", result.reason)`;

const envExample = `# Variables d'environnement (ou fichier de configuration)
FACEIN_CLIENT_URL=https://facein.example/popup/
FACEIN_API_URL=https://facein.example
FACEIN_SERVICE_ID=votre-service`;

const integrationSteps = [
  {
    id: "declarer-le-service",
    title: "1. Déclarer votre service",
    searchTerms: "identifiant service audience partenaires origines configuration",
    content: (
      <>
        <p><a href={pageUrl(pageFiles.contact)}>Contactez l’équipe FaceIN</a> pour déclarer votre service. Vous recevez un identifiant stable en minuscules (ex. <code>votre-service</code>) : c’est l’audience du jeton. FaceIN ne signe un jeton que pour un service déclaré et actif.</p>
        <p>Indiquez-nous aussi les origines de votre site (ex. <code>https://votre-site.example</code>) : la fenêtre FaceIN n’envoie le jeton qu’à elles. Un site inconnu ou désactivé est refusé.</p>
        <CodeBlock label="Configuration de votre site" code={envExample} />
        <p className="callout callout--info"><strong>Gardez le « / » final</strong> de <code>FACEIN_CLIENT_URL</code> : l’adresse <code>/popup</code> sans barre est redirigée vers <code>/popup/</code> et perd le paramètre <code>?service=</code>.</p>
        <p className="callout callout--warn"><strong>Ne mettez jamais de secret dans le navigateur.</strong> Ces trois valeurs sont des adresses publiques. Le navigateur ne fait que transmettre le jeton ; la décision d’ouvrir une session appartient à votre serveur.</p>
      </>
    ),
  },
  {
    id: "redirection",
    title: "2. Rediriger vers FaceIN",
    searchTerms: "redirection fenêtre popup postMessage FACEIN_AUTH_SUCCESS state csrf service connexion",
    content: (
      <>
        <p>Le bouton « Continuer avec FaceIN » ouvre la fenêtre FaceIN avec <code>?service=&lt;identifiant&gt;</code>. FaceIN y effectue la capture, la preuve ZKP et le liveness, puis envoie à votre page, par <code>postMessage</code>, le message <code>{"{ type: \"FACEIN_AUTH_SUCCESS\", token, user_id, service }"}</code> et se ferme. Votre site ne reçoit jamais la biométrie.</p>
        <CodeBlock label="PHP / JavaScript - page de connexion du partenaire" code={popupPhp} />
        <p className="callout callout--info"><strong>Origines déclarées.</strong> FaceIN n’envoie le message qu’aux origines déclarées pour votre service, jamais à « * ». La caméra est demandée par la fenêtre FaceIN, pas par votre site. Si le navigateur bloque la fenêtre, laissez le bouton visible pour la rouvrir.</p>
        <p className="callout callout--info"><strong>Contrôles à la réception.</strong> N’acceptez que les messages venant de l’origine FaceIN et de la fenêtre que vous avez ouverte, du bon type et pour votre service. Envoyez ensuite le jeton à votre serveur avec la valeur anti-CSRF : le <code>user_id</code> du message n’est qu’une indication tant que votre serveur n’a pas vérifié le jeton.</p>
      </>
    ),
  },
  {
    id: "verifier-le-jeton",
    title: "3. Vérifier le jeton côté serveur",
    searchTerms: "POST verify-token backend PHP Python curl service_id JWT csrf session user_id",
    content: (
      <>
        <p>Votre serveur reçoit le jeton et la valeur anti-CSRF, contrôle cette valeur, puis appelle l’API FaceIN : <code>POST /api/verify-token</code>. FaceIN vérifie la signature, l’audience <code>service_id</code>, l’expiration, la révocation et l’autorisation de l’utilisateur sur ce service.</p>
        <CodeBlock label="PHP - serveur du partenaire" code={callbackPhp} />
        <p>Reliez le compte de votre site à <code>user_id</code>. Ne vous fiez à l’adresse e-mail que si <code>email_verifie</code> vaut <code>true</code>. Si vous gardez le jeton, gardez seulement son empreinte (<code>hash('sha256', $token)</code>).</p>
        <p>Si votre serveur est en Python, le module <code>facein_verify</code> fait la même vérification, sans dépendance externe :</p>
        <CodeBlock label="Python - facein_verify.py" code={sdkPy} />
      </>
    ),
  },
  {
    id: "contrat-api",
    title: "4. Contrat API et réponse",
    searchTerms: "curl verify-token valid user_id email_verifie expires_at",
    content: (
      <>
        <p>Endpoint : <code>POST /api/verify-token</code>. Corps : <code>{"{ token, service_id }"}</code>. Réponse :</p>
        <CodeBlock label="curl" code={endpointVerify} />
        <CodeBlock label="Réponse JSON" code={responseVerify} />
        <p>Équivalent au format natif de l’API : <code>POST /api/jetons/verifier</code> avec <code>{"{ token, service }"}</code>, qui renvoie <code>{"{ valide, user_id, email, expire_le }"}</code>.</p>
        <p className="callout callout--warn"><strong>Échec fermé.</strong> Si <code>valid</code> est <code>false</code>, si la réponse est une erreur HTTP ou si FaceIN ne répond pas, n’ouvrez pas de session. Le SDK <code>facein_verify.py</code> renvoie lui aussi <code>valid=false</code> en cas d’erreur réseau.</p>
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
            <p className="note">Le site partenaire ouvre la fenêtre FaceIN, reçoit un jeton JWT quand le visiteur s’est identifié, puis le fait vérifier par son serveur auprès de l’API FaceIN. Le service ne reçoit jamais de biométrie.</p>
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
              <p><strong>Frontend partenaire</strong> : ouvre la fenêtre FaceIN (<code>/popup/?service=…</code>) et reçoit par <code>postMessage</code> le message <code>{"{ type: \"FACEIN_AUTH_SUCCESS\", token, user_id, service }"}</code>. <strong>Backend partenaire</strong> : contrôle la valeur anti-CSRF, puis appelle <code>POST /api/verify-token</code> avec <code>token</code> et <code>service_id</code>. <strong>API FaceIN</strong> : valide la signature JWT, l’audience, l’expiration, la révocation et l’autorisation du service, puis renvoie <code>{"{ valid, user_id, ... }"}</code>.</p>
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
