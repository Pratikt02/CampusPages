import { Link } from 'react-router-dom';
import { BRAND } from '../brand.js';

export function BrandLogo({ showSlogan = false }) {
  return (
    <Link to="/" className="brand" aria-label={`${BRAND.name} home`}>
      <span className="brand-logo-frame">
        <img className="brand-logo-image" src="/images/logo-mark.png" alt="" />
      </span>
      <span className="brand-copy">
        <span className="brand-name">{BRAND.name}</span>
        {showSlogan && <span className="brand-slogan">{BRAND.slogan}</span>}
      </span>
    </Link>
  );
}
