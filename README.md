# Ly — caixa de entrada assistida para Omni

Esta branch prepara a recepção de webhooks Omni para múltiplos canais/números, com escopo de conversa `channel_id + sender.identifier`, deduplicação SQLite e rascunho determinístico da resposta.

## Estado seguro desta etapa
- Receive-only: nenhum endpoint envia mensagens ao WhatsApp.
- Webhook e caixa de entrada exigem chaves separadas em headers `X-API-Key`.
- Mensagens próprias, duplicadas e eventos sem texto são ignorados.
- Comprovantes, pagamento, chamada e casos sensíveis ficam marcados para revisão humana.
- A versão não está implantada nem conectada ao canal; não coloque secrets no GitHub.

## Rotas
- `GET /health`
- `POST /webhook` — receber payload Omni `DEFAULT`, header `X-API-Key` igual a `LY_OMNI_WEBHOOK_KEY`.
- `GET /inbox` — consultar mensagens e rascunhos, header `X-API-Key` igual a `LY_INBOX_KEY`.
- `GET /inbox/{message_id}` — consultar um item autenticado.

Configure `LY_DB_PATH` em disco persistente. Use HTTPS. No Omni, registre webhook de canal com evento de mensagem recebida, formato `DEFAULT` e autenticação API_KEY. Não configure até implantar e testar o endpoint protegido.

## Testes locais
`python3 -m unittest test_omni_gateway.py` e `python3 test_ly_core.py`.

## Não é uma operação para 50 números ainda
O roteamento aceita múltiplos `channel_id`, mas capacidade, custos, requisitos comerciais e onboarding dos canais precisam ser confirmados com a Omni. Não escaneie QR nem ative produção em massa nesta etapa.
