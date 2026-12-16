import { footerGroups, pageFiles, pageUrl } from "../app/navigation";
import { BrandMark } from "../components/ui/BrandMark";

/** Pied de page commun à toutes les pages (gabarit `Layout`), connexion comprise. */
export function Footer() {
  return (
    <footer className="site-footer">
      <div className="site-footer__main container">
        <div className="site-footer__brand">
          <a className="brand" href={pageUrl(pageFiles.home)}>
            <BrandMark />
            <span>Face<b>IN</b></span>
          </a>
          <p>Se connecter avec son visage, sans jamais l’envoyer.</p>
          <span className="language-link">France (français)</span>
        </div>
        {footerGroups.map((group) => (
          <nav className="footer-group" key={group.title} aria-label={group.title}>
            <h2>{group.title}</h2>
            {group.links.map(([label, href]) => (
              <a key={label} href={href}>
                {label}
              </a>
            ))}
          </nav>
        ))}
      </div>
      <div className="site-footer__bottom container">
        <small>© 2026 FaceIN</small>
        <span>FaceIN</span>
      </div>
    </footer>
  );
}
