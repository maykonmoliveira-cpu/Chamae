# Chamaê

Aplicação web do marketplace Chamaê. A versão publicada pelo GitHub Pages usa o arquivo `index.html` na raiz do repositório. O aplicativo Android com Capacitor utiliza `www/index.html`, gerado a partir do mesmo arquivo-fonte.

## Fonte única da aplicação

- **Fonte oficial:** `index.html`
- **Pacote Android:** `www/index.html` (cópia gerada pelo comando de build)
- **Configuração Capacitor:** `capacitor.config.ts` (webDir: `www`)

Não edite `www/index.html` manualmente. Execute `npm run build` para sincronizá-lo com a fonte oficial.

## Desenvolvimento

Requer Node.js 20 ou superior.

```bash
npm install
npm run web
```

## Android

```bash
npm install
npm run cap:sync
npm run android
```

O comando `cap:sync` copia a fonte oficial para `www/` e sincroniza os arquivos nativos Android. A compilação, assinatura e publicação do AAB ainda exigem Android Studio e Android SDK configurados.

## Publicação Web

O GitHub Actions publica a raiz do repositório no GitHub Pages. O workflow está em `.github/workflows/deploy.yml`.

- **Autenticação:** login por CPF e senha via Edge Function `chamae-login-cpf`; o e-mail permanece no cadastro para recuperação de senha. A função usa limites de tentativas e não envia códigos por SMS, WhatsApp ou e-mail no login.

## Integrações e limitações conhecidas

O código cliente usa Supabase Auth, banco de dados, Storage e Realtime. A chave publicável pode estar no cliente; nunca coloque uma chave `service_role` no front-end. A segurança depende de políticas RLS e permissões corretas no projeto Supabase.

A presença de campos de preço e de solicitações no banco não representa processamento de pagamento. Antes de habilitar cobranças, é necessário integrar um gateway, validar webhooks no servidor e testar estornos, cancelamentos e repasses. Não considerar pagamentos ativos até essa integração ser implementada e validada.

## Antes do lançamento

- Validar políticas RLS de todas as tabelas e buckets.
- Testar cadastro, autenticação, recuperação de senha e perfis.
- Testar contratação, cancelamento, chat, notificações, avaliações e fidelidade com contas distintas.
- Validar upload e acesso privado aos documentos dos profissionais.
- Integrar e testar pagamentos em ambiente sandbox.
- Testar o site em iPhone e Android e validar a versão nativa no Android Studio.
