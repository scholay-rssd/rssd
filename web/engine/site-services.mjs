import analytics from '../../sites/analytics.json' with {type:'json'};
import {profiles} from '../../scripts/site-config.mjs';

// Public identifiers and verification files, never authentication credentials.
export const verificationFiles={
  'googlec9da0a94ddf2a20d.html':'google-site-verification: googlec9da0a94ddf2a20d.html',
  'BingSiteAuth.xml':'<?xml version="1.0"?>\n<users>\n  <user>DAB1B0176A07FA26EC22A6B9259326F9</user>\n</users>\n'
};

const privateRoute = /^\/(?:[a-z]{2}\/)?(?:guestbook|account|manage|admin|api|export|downloads)(?:\/|$)/i;

// This function is embedded in public HTML. Only its arguments and browser
// globals are available at runtime. Check the actual origin even for a copy
// of a fully built release served on a preview host.
function installSiteAnalytics(origin, clarityProjectId, measurementId, excludedRoutes) {
  if (location.origin !== origin || excludedRoutes.test(location.pathname) || window.rssdAnalyticsLoaded) return;
  window.rssdAnalyticsLoaded = true;

  function loadScript(src) {
    const script = document.createElement('script');
    script.async = true;
    script.src = src;
    document.head.appendChild(script);
  }

  window.dataLayer = window.dataLayer || [];
  window.gtag = window.gtag || function () { window.dataLayer.push(arguments); };
  window.gtag('js', new Date());
  window.gtag('config', measurementId);
  loadScript('https://www.googletagmanager.com/gtag/js?id=' + measurementId);

  window.clarity = window.clarity || function () {
    (window.clarity.q = window.clarity.q || []).push(arguments);
  };
  window.clarity('set', 'site', location.hostname);
  const startClarity = () => loadScript('https://www.clarity.ms/tag/' + clarityProjectId);
  if (window.requestIdleCallback) window.requestIdleCallback(startClarity, {timeout: 4000});
  else window.setTimeout(startClarity, 0);
}

export function addSiteAnalytics(html, {site, route}) {
  if (!route.endsWith('/') || privateRoute.test(route) || !html.includes('</head>') ||
      /<script\b[^>]*\sdata-site-analytics[\s=>]/i.test(html)) return html;
  const canonical = profiles.find(profile => profile.id === site.id)?.origin;
  if (!canonical || site.origin !== canonical) return html;
  const {clarityProjectId, googleMeasurementId} = analytics;
  if (typeof clarityProjectId !== 'string' || !/^[a-z0-9]+$/.test(clarityProjectId) ||
      typeof googleMeasurementId !== 'string' || !/^G-[A-Z0-9]+$/.test(googleMeasurementId)) {
    throw Error('Invalid site analytics destination');
  }
  const args = [canonical, clarityProjectId, googleMeasurementId].map(value => JSON.stringify(value)).join(', ');
  const script = `<script data-site-analytics>(${installSiteAnalytics})(${args}, ${privateRoute});</script>`;
  return html.replace('</head>', () => script + '</head>');
}
