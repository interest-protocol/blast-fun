# Use your own AI provider with the private Telegram worker

The private pilot supports one linked Blast account and one active Telegram grant per worker. Only the operator who owns that account should configure a personal key. Keep it in the worker's secret store. Never paste keys into Telegram, the Blast page, logs or support tickets.

## Check billing first

| Provider | Where to start | Planner |
| --- | --- | --- |
| OpenAI | [Claim eligible API credits](https://help.openai.com/en/articles/20001626-api-credits-benefit-for-eligible-chatgpt-subscriptions) and create a restricted [project key](https://platform.openai.com/api-keys) with Responses access. Use a project key starting with `sk-proj-`. | GPT-5.4 mini |
| Anthropic | [Check your plan's API credits](https://support.claude.com/en/articles/9876003-why-is-claude-api-usage-billed-separately-from-my-paid-claude-plan) and use the [Claude Console](https://platform.claude.com/settings/keys) organization with those credits. | Claude Haiku 5.5 |
| OpenRouter | Create a dedicated [API key](https://openrouter.ai/settings/keys) and set its spending limit. | Haiku |

Confirm the organization, available credits and billing settings with your provider. Usage can accrue charges when credits expire or run out. Blast cannot see your remaining provider balance.

## Configure one connection

1. Link the account first. Stop the private poller before switching providers. Take the account UUID and active grant UUID from the verified Telegram link. A username alone cannot identify either.
2. Set `BLAST_TELEGRAM_PROVIDER_ACCOUNT_ID` and `BLAST_TELEGRAM_PROVIDER_GRANT_ID` on both the API and worker. The existing owner, Privy identity and single allowed sender checks still apply.
3. On the worker alone, set `BLAST_TELEGRAM_AI_PROVIDER` to `anthropic`, `openai` or `openrouter`. Inject `BLAST_TELEGRAM_PROVIDER_KEY` from the worker's secret store. Keep the provider key out of the web and API processes.
4. Restart the worker. Use `/status` to check who will bill you before sending prompts. Create or refresh the AI wallet on Blast. Use `/briefing` for current balances and the launch quote without calling a model.

If the worker cannot verify the selected provider or link, it pauses direct AI. It never retries against hosted credits. Reconnecting changes the grant and requires updating the binding. Remove all four worker settings and both API bindings to return to the hosted trial or prepaid plan. Revoke unused keys with the provider.

The planner receives the filtered prompt. It cannot sign, fund a wallet, change the target or adjust slippage. Blast checks a proposed trade against the original request and requires a separate signature.
