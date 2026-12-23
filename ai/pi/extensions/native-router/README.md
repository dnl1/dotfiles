# Piloto de roteador nativo do Pi

Modelo virtual `pi-native-router/pilot`, pela API `registerVirtualModel`, validado no Pi 1.11.0 com as correções locais descritas abaixo. O Pi mantém autenticação, streaming e execução das ferramentas. O piloto não altera o modelo padrão nem os providers existentes.

## Instalação e reparo no Mac e WSL

O bootstrap aplica os patches de segurança e só depois vincula este diretório a `~/.pi/agent/extensions/native-router`. O código e os testes ficam nos dotfiles; logins e configurações continuam locais. Um diretório anterior é preservado em `~/.pi/agent/backups/`.

`ai/pi/apply-native-router.py` confere as versões e os hashes de `safety-patches.json` antes de modificar a instalação. Aplica os patches em staging, verifica o resultado e guarda os originais em backup. Arquivos já corrigidos não são reescritos. Versões ou conteúdos desconhecidos interrompem a aplicação, sem substituir alterações locais.

Depois de um `pi update` ou de reinstalar a ponte, reaplique antes de abrir o piloto. Na raiz do seu checkout dos dotfiles:

```bash
python3 ai/pi/apply-native-router.py ~/.pi/agent
node --test ~/.pi/agent/extensions/native-router/router.test.ts ~/.pi/agent/extensions/native-router/bridge.test.mjs ~/.pi/agent/extensions/native-router/context.test.mjs
```

O sync do Git não detecta sozinho uma reinstalação do Pi. O patch está validado para Pi `1.11.0` e ponte `0.9.3`; uma versão nova exige revisar os patches, hashes e testes. O bootstrap exige pelo menos Pi `1.11.0`, mas isso não torna versões posteriores automaticamente compatíveis.

## Ativar e voltar

Depois de aplicar patches, reinicie o processo com `pi --resume` e selecione a sessão. Apenas `/reload` não recarrega o core do Pi nem garante recarregar a ponte. Numa sessão que já iniciou com as correções:

```text
/reload
/model pi-native-router/pilot
```

Selecione o piloto depois da inicialização. O roteador antigo pode selecionar o próprio modelo durante o startup se estiver habilitado. A seleção manual desativa o roteamento dele nessa sessão; mantenha `pi-routing-compat`, que também registra o provider Codex.

Para sair do piloto:

```text
/model claude-bridge/claude-opus-5-5
```

Também é possível escolher o antigo `pi-auto-model/auto` no seletor de modelos. Nenhum arquivo de configuração precisa ser restaurado.

## Decisão

- Só considera `claude-bridge/claude-opus-5-5` e `openai-codex/gpt-6.1-sol` com autenticação indicada como configurada pelo registry. Isso não comprova saldo nem validade do login.
- Em mensagens novas do usuário, consulta `typesafe/jev-latest`. Trabalho rotineiro, autocontido e com probabilidade `standard` de pelo menos `0.80` vai para Sol. Os demais casos vão para Opus.
- Sem Jev configurado, usa Opus. Se apenas um dos dois modelos físicos estiver configurado, usa esse modelo sem consultar Jev. Se nenhum estiver, retorna erro.
- Continuações de ferramentas e chamadas diretas, incluindo compactação, preservam o modelo físico anterior e seu nível de raciocínio. Retries priorizam o modelo que falhou. Se esse modelo perder a configuração, retorna erro em vez de trocar de provider silenciosamente.
- O Pi ajusta o raciocínio às capacidades do modelo físico. O piloto não reduz o modelo por ter ocorrido uma edição.

Jev recebe apenas o texto da última mensagem do usuário, com limite de 16.000 caracteres. Mensagens vazias, maiores que o limite ou com imagem seguem para Opus sem classificação. O piloto não envia instruções de sistema, histórico anterior nem resultados de ferramentas ao classificador. O texto atual ainda pode conter dados privados e será enviado ao serviço hospedado da TypeSafe quando Jev estiver configurado.

A chamada de classificação recebe um sinal de timeout de 5 segundos. Falhas, timeout ou respostas incertas levam a Opus; cancelamento pelo usuário interrompe o roteamento. O consumo informado pelo classificador entra no registro de uso do Pi. Preço zero no catálogo não comprova gratuidade do serviço.

O piloto não provisiona credenciais. Para configurar Jev, use o fluxo OpenBao do ambiente; não grave chaves nesta extensão.

## Contexto e auto compactação

O piloto exige auto compactação habilitada nas configurações efetivas do Pi, incluindo as do projeto. Se estiver desabilitada, bloqueia os pedidos do agente antes da classificação; `/compact` continua disponível. Os modelos configurados no pool precisam declarar `contextWindow` e `maxTokens` como inteiros positivos válidos. Limites ausentes ou inválidos interrompem o roteamento.

O Pi escolhe o modelo físico e verifica a estimativa de contexto contra a janela desse modelo antes do envio. Compacta quando `contextTokens > contextWindow - reserveTokens`, mantendo a rota escolhida. Nas configurações atuais, a reserva padrão é de 16.384 tokens e o histórico recente preservado é de 20.000 tokens. A reserva dispara a compactação; o dimensionamento nativo da saída calcula separadamente o espaço restante para resposta e sua margem de segurança.

Os ajustes `reserveTokens` e `keepRecentTokens` são os da seleção `pi-native-router/pilot`. Para personalizá-los só no piloto, use essa chave em `compaction.modelOverrides`; os overrides de Opus ou Sol não substituem os da seleção virtual nesse caminho. O piloto não altera essas configurações.

O Pi 1.11.0 recebeu uma correção local em `dist/core/agent-session.js`: depois da tentativa de auto compactação, reavalia o contexto. Se continuar acima do limiar, interrompe antes da requisição conversacional, inclusive quando a compactação falha, é cancelada ou não consegue reduzir uma mensagem grande. O erro orienta a usar `/compact` ou reduzir a entrada. A correção está em `pi-1.11-context-guard.patch`; ela afeta o caminho de modelos virtuais do Pi, não o proxy do roteador antigo. Uma atualização ou reinstalação do Pi pode removê-la. Reinicie o processo para carregá-la e execute os testes após atualizar.

A contagem é estimada. Um tokenizer diferente no provider ou conteúdo acrescentado depois da projeção ainda pode causar overflow; a recuperação nativa permite uma tentativa de compactar e repetir nesses casos. Não há garantia de eliminar todo erro do provider. Uma mensagem ou instrução de sistema grande demais pode exigir redução manual.

## Limites do piloto

Uma nova mensagem do usuário pode mudar o modelo físico e perder o cache anterior. A afinidade cobre as continuações do turno, não uma sessão inteira. O limiar `0.80` ainda não foi calibrado com tarefas reais em português ou código.

A extensão atual `usage-fallback` não cobre este modelo virtual. O piloto não reproduz a rotação automática de contas, as cotas nem o circuit breaker do roteador antigo. Em limite de uso, volte manualmente a um modelo físico ou ao roteador antigo.

A validação local cobre decisões de rota, limites inválidos, compactação na sessão nativa e bloqueio antes do transporte conversacional, com conteúdo e transporte simulados. Também cobre tipos, carregamento/registro da extensão e replay da ponte. Não comprova ferramentas, autenticação, qualidade, custo ou latência em uma sessão real. O teste real deve incluir uma tarefa com ferramenta e continuação, cancelamento e comparação com o Opus fixo.

## Correção local da ponte Claude

A ponte `pi-claude-bridge@0.9.3` reconstruía a seção `model` depois de `cwd`, em ordem diferente do builder do Pi. Isso causava `prompt-capture: no capture` tanto no piloto quanto no roteador antigo. A instalação local recebeu uma correção de uma linha em `~/.pi/agent/npm/node_modules/pi-claude-bridge/src/transcript.ts`, sem afrouxar a validação das instruções.

O patch está em `claude-bridge-model-section.patch`. Uma atualização ou reinstalação da ponte pode sobrescrever a correção; execute o teste da ponte após atualizar. Ele usa o Pi indicado por `~/.pi/agent/install/current-version`, sem criar sessão ou chamar modelos.

Depois de aplicar a correção, reinicie o processo do Pi e retome a sessão antes de testar. Apenas `/reload` pode manter módulos da ponte em cache.

## Testes offline

```bash
node --test ~/.pi/agent/extensions/native-router/router.test.ts ~/.pi/agent/extensions/native-router/bridge.test.mjs ~/.pi/agent/extensions/native-router/context.test.mjs
```

Não use o `npm test` do pacote `pi-routing-compat` para validar este piloto: ele inclui um smoke test que pode chamar modelos reais.
