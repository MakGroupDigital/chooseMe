# Fiche Technique - Site Web Vitrine Choose Me 🏆

## 📋 Table des Matières
1. [Vue d'ensemble du projet](#vue-densemble-du-projet)
2. [Architecture technique](#architecture-technique)
3. [Charte graphique complète](#charte-graphique-complète)
4. [Structure des pages](#structure-des-pages)
5. [Fonctionnalités principales](#fonctionnalités-principales)
6. [Spécifications techniques](#spécifications-techniques)
7. [Intégrations et API](#intégrations-et-api)
8. [Optimisations et performances](#optimisations-et-performances)
9. [Plan de déploiement](#plan-de-déploiement)
10. [Maintenance et évolution](#maintenance-et-évolution)

---

## 1. Vue d'ensemble du projet

### 🎯 Objectif du site vitrine
Le site vitrine de Choose Me a pour objectif de présenter la plateforme de recrutement sportif d'élite, de convertir les visiteurs en utilisateurs inscrits, et de démontrer la valeur unique de l'application.

### 🎖️ Proposition de valeur
- **Pour les athlètes** : Visibilité maximale auprès des recruteurs, clubs et médias
- **Pour les recruteurs** : Accès à un vivier de talents filtré et qualifié
- **Pour les clubs** : Outil de recrutement moderne avec analyse de performance
- **Pour la presse** : Source d'actualités et de reportages exclusifs

### 👥 Public cible
1. **Athlètes** (15-35 ans) - Football, basketball, athlétisme
2. **Recruteurs** - Agents sportifs, scouts professionnels
3. **Clubs** - Équipes professionnelles et semi-pro
4. **Médias** - Journalistes sportifs, influenceurs
5. **Familles** - Parents de jeunes talents

---

## 2. Architecture technique

### 🏗️ Stack technologique

#### Frontend
- **Framework** : React 19 avec TypeScript
- **Build tool** : Vite (ultra-rapide)
- **Styling** : Tailwind CSS v4 + CSS Modules
- **Routing** : React Router v6
- **State management** : React Context + Zustand
- **Icônes** : Lucide React
- **Animations** : Framer Motion

#### Backend & Infrastructure
- **Authentification** : Firebase Authentication
- **Base de données** : Firestore (NoSQL)
- **Stockage** : Firebase Storage
- **Hébergement** : Firebase Hosting
- **Fonctions serverless** : Cloud Functions
- **CDN** : Firebase CDN intégré

#### Développement
- **Langage** : TypeScript 5.x
- **Package manager** : npm / yarn
- **Linting** : ESLint + Prettier
- **Tests** : Vitest + React Testing Library
- **CI/CD** : GitHub Actions

### 📁 Structure du projet
```
choose-me-web-vitrine/
├── public/                    # Assets statiques
│   ├── favicon/
│   ├── images/
│   └── videos/
├── src/
│   ├── components/           # Composants réutilisables
│   │   ├── layout/
│   │   ├── ui/
│   │   └── sections/
│   ├── pages/               # Pages du site
│   │   ├── Home/
│   │   ├── Features/
│   │   ├── Pricing/
│   │   ├── About/
│   │   └── Contact/
│   ├── hooks/               # Custom hooks
│   ├── utils/               # Utilitaires
│   ├── types/               # Types TypeScript
│   ├── styles/              # Styles globaux
│   └── config/              # Configuration
└── package.json
```

---

## 3. Charte graphique complète

### 🎨 Palette de couleurs

#### Couleurs principales
```css
/* Couleurs de base */
--primary: #FF6B35;          /* Orange sportif - énergie, action */
--primary-dark: #E55A2B;     /* Orange foncé */
--primary-light: #FF8B5C;    /* Orange clair */

--secondary: #1A73E8;        /* Bleu Google - confiance, professionnalisme */
--secondary-dark: #0D47A1;   /* Bleu foncé */
--secondary-light: #4285F4;  /* Bleu clair */

/* Couleurs neutres */
--black: #050505;            /* Noir profond */
--dark: #1A1A1A;             /* Gris très foncé */
--gray-dark: #2D2D2D;        /* Gris foncé */
--gray: #5F5F5F;             /* Gris moyen */
--gray-light: #8E8E8E;       /* Gris clair */
--light: #F5F5F5;            /* Gris très clair */
--white: #FFFFFF;            /* Blanc pur */

/* Couleurs d'accent */
--success: #34A853;          /* Vert - succès, validation */
--warning: #FBBC05;          /* Jaune - attention, warning */
--error: #EA4335;            /* Rouge - erreur, danger */
--info: #4285F4;             /* Bleu info */
```

#### Application des couleurs
- **Backgrounds** : `--black` pour fond principal, `--dark` pour sections
- **Textes** : `--white` sur fond sombre, `--black` sur fond clair
- **Boutons primaires** : `--primary` avec hover `--primary-dark`
- **Boutons secondaires** : `--secondary` avec hover `--secondary-dark`
- **Liens** : `--secondary` avec underline au hover
- **Bordures** : `--gray-dark` pour séparations

### 🔤 Typographie

#### Police principale : Inter
- **Famille** : `'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`
- **Poids disponibles** : 300, 400, 500, 600, 700, 800
- **Caractéristiques** : Excellente lisibilité, moderne, neutre

#### Hiérarchie typographique
```css
/* Échelle typographique (ratio 1.25) */
--text-xs: 0.75rem;    /* 12px - légendes, labels */
--text-sm: 0.875rem;   /* 14px - petits textes */
--text-base: 1rem;     /* 16px - corps de texte */
--text-lg: 1.125rem;   /* 18px - sous-titres */
--text-xl: 1.25rem;    /* 20px - titres sections */
--text-2xl: 1.5rem;    /* 24px - titres moyens */
--text-3xl: 1.875rem;  /* 30px - titres importants */
--text-4xl: 2.25rem;   /* 36px - titres héro */
--text-5xl: 3rem;      /* 48px - titres page */
--text-6xl: 3.75rem;   /* 60px - titres impact */

/* Line heights */
--leading-tight: 1.2;
--leading-normal: 1.5;
--leading-relaxed: 1.75;
```

### 🎭 Design System

#### Espacement (Spacing Scale)
```css
--space-1: 0.25rem;   /* 4px */
--space-2: 0.5rem;    /* 8px */
--space-3: 0.75rem;   /* 12px */
--space-4: 1rem;      /* 16px */
--space-5: 1.25rem;   /* 20px */
--space-6: 1.5rem;    /* 24px */
--space-8: 2rem;      /* 32px */
--space-10: 2.5rem;   /* 40px */
--space-12: 3rem;     /* 48px */
--space-16: 4rem;     /* 64px */
--space-20: 5rem;     /* 80px */
--space-24: 6rem;     /* 96px */
```

#### Bordures et ombres
```css
/* Bordures */
--radius-sm: 0.25rem;   /* 4px - petits éléments */
--radius-md: 0.5rem;    /* 8px - boutons, cartes */
--radius-lg: 1rem;      /* 16px - sections arrondies */
--radius-xl: 1.5rem;    /* 24px - éléments spéciaux */
--radius-full: 9999px;  /* Cercles, avatars */

/* Ombres */
--shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.05);
--shadow-md: 0 4px 6px -1px rgba(0, 0, 0, 0.1);
--shadow-lg: 0 10px 15px -3px rgba(0, 0, 0, 0.1);
--shadow-xl: 0 20px 25px -5px rgba(0, 0, 0, 0.1);
--shadow-2xl: 0 25px 50px -12px rgba(0, 0, 0, 0.25);
```

#### Composants UI
- **Boutons** : Rounded corners (--radius-md), padding uniforme
- **Cartes** : Background `--dark`, border `--gray-dark`, shadow `--shadow-md`
- **Inputs** : Background `--black`, border `--gray-dark`, focus ring `--primary`
- **Modals** : Background overlay `rgba(5, 5, 5, 0.8)`, content `--dark`
- **Navigation** : Fixed bottom/top avec blur effect

### 🎬 Animations et transitions
```css
/* Durations */
--duration-fast: 150ms;
--duration-normal: 300ms;
--duration-slow: 500ms;

/* Easing functions */
--ease-in: cubic-bezier(0.4, 0, 1, 1);
--ease-out: cubic-bezier(0, 0, 0.2, 1);
--ease-in-out: cubic-bezier(0.4, 0, 0.2, 1);

/* Animations spécifiques */
@keyframes fadeIn {
  from { opacity: 0; }
  to { opacity: 1; }
}

@keyframes slideUp {
  from { transform: translateY(20px); opacity: 0; }
  to { transform: translateY(0); opacity: 1; }
}

@keyframes pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.5; }
}
```

---

## 4. Structure des pages

### 🏠 Page d'accueil (Home)
**Objectif** : Capturer l'attention, expliquer la valeur, convertir

**Sections** :
1. **Hero section** : Titre impactant + CTA principal + Video teaser
2. **Value proposition** : 4 cartes (Athlètes, Recruteurs, Clubs, Presse)
3. **Features showcase** : Carrousel des fonctionnalités principales
4. **How it works** : Timeline en 3 étapes
5. **Testimonials** : Témoignages d'utilisateurs réels
6. **Stats** : Chiffres clés (utilisateurs, matchs, succès)
7. **CTA final** : Inscription gratuite

### ⚡ Page Fonctionnalités
**Objectif** : Détail complet des fonctionnalités

**Sections** :
1. **Feed intelligent** : Algorithme TikTok-like
2. **Profils détaillés** : Vidéos, stats, performances
3. **Matchs en direct** : Pronostics, wallet virtuel
4. **Recrutement avancé** : Filtres, matching algorithm
5. **Analytics** : Tableaux de bord personnalisés
6. **Mobile first** : PWA, notifications push

### 💰 Page Tarifs
**Objectif** : Conversion en plans payants

**Plans** :
1. **Gratuit** : Profil basique, 5 vidéos, feed limité
2. **Pro Athlète** (9.99€/mois) : Vidéos illimitées, analytics, visibilité boostée
3. **Recruteur Pro** (49.99€/mois) : Accès complet, filtres avancés, contact direct
4. **Club Entreprise** (199.99€/mois) : Multi-utilisateurs, API, support prioritaire

### 👥 Page À propos
**Objectif** : Créer confiance et transparence

**Sections** :
1. **Notre histoire** : Origine du projet
2. **Notre mission** : Révolutionner le recrutement sportif
3. **L'équipe** : Photos et bios des fondateurs
4. **Partenaires** : Logos des clubs et organisations partenaires
5. **Presse** : Articles et mentions médias

### 📞 Page Contact
**Objectif** : Support et génération de leads

**Éléments** :
1. **Formulaire de contact** : Nom, email, type, message
2. **FAQ** : Questions fréquentes
3. **Support** : Email, téléphone, chat en direct
4. **Réseaux sociaux** : Liens vers les plateformes
5. **Newsletter** : Inscription aux updates

### 🔐 Pages d'authentification
- **Login** : Email/mot de passe + Google OAuth
- **Register** : Formulaire d'inscription en 3 étapes
- **Password reset** : Récupération de mot de passe
- **Email verification** : Confirmation d'email

---

## 5. Fonctionnalités principales

### 🎯 Feed intelligent type TikTok
- **Algorithme de recommandation** basé sur :
  - Engagement (likes, commentaires, partages)
  - Fraîcheur du contenu
  - Détection de contenu viral
  - Abonnements et interactions
  - Diversité du contenu
- **Swipe vertical** pour navigation
- **Autoplay vidéo** avec son optionnel
- **Actions rapides** : Like, comment, partage

### 👤 Système de profils multi-types
- **4 types d'utilisateurs** :
  1. **Athlètes** : Vidéos de performance, stats, palmarès
  2. **Recruteurs** : Filtres avancés, listes de favoris, notes
  3. **Clubs** : Page équipe, besoins de recrutement, analytics
  4. **Presse** : Accès média, contenu exclusif, interviews
- **Profils publics/privés** avec contrôles de visibilité
- **Verification badge** pour profils certifiés

### 🎥 Gestion de contenu vidéo
- **Upload vidéo** jusqu'à 500MB
- **Compression automatique** pour mobile
- **Watermarking** optionnel
- **Analytics vidéo** : vues, engagement, retention
- **Playlists** et collections

### ⚽ Matchs en direct & pronostics
- **Calendrier des matchs** en temps réel
- **Système de pronostics** avec cotes
- **Wallet virtuel** pour les paris
- **Classement** des meilleurs pronostiqueurs
- **Notifications** pour les matchs importants

### 💰 Système de wallet et paiements
- **Wallet virtuel** avec solde
- **Dépôts** : Carte bancaire, PayPal, virement
- **Retraits** : Virement bancaire, PayPal
- **Historique des transactions**
- **Sécurité** : 2FA, validation des transactions

### 🔔 Notifications et communication
- **Notifications push** en temps réel
- **Messagerie interne** entre utilisateurs
- **Système de follow** avec notifications
- **Alertes personnalisables**

---

## 6. Spécifications techniques

### 📱 Responsive Design
- **Mobile first** : 320px → 768px
- **Tablet** : 768px → 1024px
- **Desktop** : 1024px → 1440px+
- **Large screens** : 1440px+

**Breakpoints** :
```css
--breakpoint-sm: 640px;
--breakpoint-md: 768px;
--breakpoint-lg: 1024px;
--breakpoint-xl: 1280px;
--breakpoint-2xl: 1536px;
```

### ♿ Accessibilité (WCAG 2.1 AA)
- **Contraste** : Minimum 4.5:1 pour texte normal
- **Navigation clavier** : Tab order, focus states
- **Screen readers** : ARIA labels, semantic HTML
- **Reduced motion** : Support des préférences utilisateur
- **Text resize** : Jusqu'à 200% sans perte de contenu

### 🔒 Sécurité
- **HTTPS** obligatoire
- **CSP headers** pour prévention XSS
- **Firebase Security Rules** pour Firestore
- **Input validation** côté client et serveur
- **Rate limiting** sur les API
- **Données sensibles** : Chiffrement au repos

### 📊 Analytics et tracking
- **Google Analytics 4** avec consentement
- **Hotjar** pour heatmaps et enregistrements
- **Custom events** pour funnel tracking
- **A/B testing** avec Firebase Remote Config
- **Error tracking** avec Sentry

---

## 7. Intégrations et API

### 🔗 Intégrations tierces
1. **Firebase** : Auth, Firestore, Storage, Hosting
2. **Google OAuth** : Connexion avec compte Google
3. **Stripe** : Paiements en ligne
4. **SendGrid** : Emails transactionnels
5. **TheSportsDB** : Données sportives en temps réel
6. **Cloudinary** : Optimisation d'images/vidéos

### 📡 API REST
**Base URL** : `https://api.choose-me.app/v1`

**Endpoints principaux** :
- `GET /users/{id}` : Récupérer un profil
- `POST /users` : Créer un compte
- `GET /videos` : Liste des vidéos
- `POST /videos` : Upload une vidéo
- `GET /matches` : Matchs en direct
- `POST /predictions` : Soumettre un pronostic
- `GET /wallet/balance` : Solde du wallet

**Documentation API** : Swagger/OpenAPI disponible

---

## 8. Optimisations et performances

### ⚡ Performance web
- **Lighthouse score** : Objectif >90 sur mobile
- **Core Web Vitals** :
  - LCP < 2.5s
  - FID < 100ms
  - CLS < 0.1
- **Code splitting** automatique avec Vite
- **Lazy loading** des images et composants
- **Preloading** des routes critiques

### 🖼️ Optimisation des assets
- **Images** : WebP format, responsive avec srcset
- **Vidéos** : H.264/WebM, adaptive bitrate streaming
- **Fonts** : WOFF2, subsetting, font-display: swap
- **Icons** : SVG sprites, icon font pour petites icônes

### 🔄 Caching strategy
- **Service Worker** pour offline capability
- **CDN caching** : Firebase CDN avec invalidation
- **Browser caching** : Assets statiques (1 an)
- **API caching** : Redis pour données fréquentes

---

## 9. Plan de déploiement

### 🚀 Environnements
1. **Development** : `dev.choose-me.app` - Branche `develop`
2. **Staging** : `staging.choose-me.app` - Branche `staging`
3. **Production** : `choose-me.app` - Branche `main`

### 🔄 CI/CD Pipeline
```yaml
# .github/workflows/deploy.yml
name: Deploy
on:
  push:
    branches: [main, staging, develop]

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3
      - uses: actions/setup-node@v3
      - run: npm ci
      - run: npm run lint
      - run: npm run test

  build:
    needs: test
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3
      - uses: actions/setup-node@v3
      - run: npm ci
      - run: npm run build
      - uses: actions/upload-artifact@v3
        with:
          name: build
          path: dist/

  deploy:
    needs: build
    runs-on: ubuntu-latest
    steps:
      - uses: actions/download-artifact@v3
        with:
          name: build
      - uses: FirebaseExtended/action-hosting-deploy@v0
        with:
          repoToken: '${{ secrets.GITHUB_TOKEN }}'
          firebaseServiceAccount: '${{ secrets.FIREBASE_SERVICE_ACCOUNT }}'
          channelId: live
          projectId: choose-me-prod
```

### 📈 Monitoring post-déploiement
- **Uptime monitoring** : UptimeRobot
- **Error tracking** : Sentry
- **Performance monitoring** : Google PageSpeed Insights
- **User feedback** : Hotjar surveys
- **Business metrics** : Google Analytics custom dashboards

---

## 10. Maintenance et évolution

### 🔧 Maintenance régulière
- **Mises à jour de sécurité** : Weekly
- **Dépendances** : Monthly updates
- **Backups** : Daily automatiques
- **Audits performance** : Monthly
- **Tests d'accessibilité** : Quarterly

### 🚀 Roadmap d'évolution
**Q3 2024** :
- [ ] Intégration LinkedIn pour recruteurs
- [ ] API publique pour partenaires
- [ ] Système de badges et récompenses

**Q4 2024** :
- [ ] Application mobile native (React Native)
- [ ] Intelligence artificielle pour matching
- [ ] Marketplace de services (coaching, etc.)

**2025** :
- [ ] Expansion internationale (US, UK, Asia)
- [ ] E-sports integration
- [ ] NFT pour moments sportifs

### 📋 Checklist de lancement
- [ ] Tests de charge (10k utilisateurs simultanés)
- [ ] Audit de sécurité complet
- [ ] Documentation utilisateur complète
- [ ] Plan de support client
- [ ] Plan de communication marketing
- [ ] Backup et disaster recovery plan

---

## 📞 Contact et support

### Équipe technique
- **CTO** : [Nom] - cto@choose-me.app
- **Lead Developer** : [Nom] - dev@choose-me.app
- **Designer** : [Nom] - design@choose-me.app

### Support utilisateur
- **Email** : support@choose-me.app
- **Téléphone** : +33 1 XX XX XX XX
- **Chat en direct** : Disponible sur le site
- **Documentation** : docs.choose-me.app

### Réseaux sociaux
- **Twitter** : @ChooseMeApp
- **LinkedIn** : Choose Me
- **Instagram** : @choose.me.app
- **YouTube** : Choose Me Channel

---

## 📄 Documents annexes

1. **Guide de style complet** : `/docs/style-guide.pdf`
2. **Documentation API** : `https://api.choose-me.app/docs`
3. **Manuel utilisateur** : `/docs/user-manual.pdf`
4. **Plan de sécurité** : `/docs/security-plan.pdf`
5. **Contrat de maintenance** : `/docs/maintenance-contract.pdf`

---

**Dernière mise à jour** : 6 mai 2026  
**Version du document** : 2.0  
**Statut** : Approuvé pour développement

---

🏆 **Choose Me** - Révolutionnez le recrutement sportif  
🌐 **Site** : https://choose-me.app  
📧 **Contact** : contact@choose-me.app  
📱 **App Store** : À venir  
🤖 **Play Store** : À venir