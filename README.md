# Winter cattle shelter

A Winter Hacks prototype for Indian cattle shelter caretakers. It turns confirmed herd and pen observations, available resources, and an outdoor forecast into an overnight checklist. Each action names the animal group, the timing, and the reason it was selected.

The prototype prioritizes exposure checks. It does not diagnose cold stress, estimate indoor temperature, prescribe treatment, or apply breed-specific temperature thresholds. Field use requires local veterinary review. The example shelter and all before/after results are simulated.

## Run locally

Requires Node.js 24.

```sh
npm ci
npm run dev
```

Open [the local app](http://127.0.0.1:5173/). Use **Replay before shelter change**, then **Replay after shelter change**. The simulated weather is the same in both runs. The app reserves dry pen space for the calves before the change and shows routine checks once their group is already sheltered. To try a spending approval, set the confirmed spare dry pen spaces to zero in the before profile, save, and prepare a new plan.

Local sessions use in-memory storage. Live mode can retrieve the outdoor forecast from Open-Meteo. The AWS deployment provides persistent data, scheduled runs and cloud speech.

```sh
npm test
npm run typecheck
npm run build
npm run build:lambda
```

## Deploy to Mumbai

Use AWS CLI credentials with permission to deploy the stack and an installed AWS SAM CLI. Check that the account can invoke the Claude Haiku 4.5 India inference profile. In deployment prompts, enter a unique demo token of at least 24 characters. Keep the token private.

```sh
aws sts get-caller-identity
sam validate --lint --region ap-south-1
sam build
sam deploy --guided --region ap-south-1
```

Set `FrontendOrigin` to the HTTPS origin used to host the Vite frontend. For a local browser using the deployed API, keep the default `http://localhost:5173` and open that exact address. Copy the stack's `ApiOrigin` output to the frontend's `VITE_API_ORIGIN` setting before starting or building it. For example, in PowerShell:

```powershell
$env:VITE_API_ORIGIN = 'https://your-api-id.execute-api.ap-south-1.amazonaws.com'
npm.cmd run dev
```

The API uses DynamoDB conditional writes. EventBridge Scheduler invokes the nightly Lambda at 16:00 IST for the 18:00–06:00 window. To verify the deployed path, save a profile in Live mode, allow a scheduled invocation, and match the app's run identifier to the Lambda log. For a timing-controlled demo, an authorized deployer can schedule a one-time invocation with the same `scheduledTime` and `runId` fields. The API uses private S3 and Transcribe for short recordings, Bedrock for proposed fields, and Polly for bilingual playback. Check each capability on a real phone with the deployed API.

## Evidence and credits

- [K-State cattle cold stress guide](https://www.k-state.edu/news/beef-tips/articles/2024/01/cold-stress-impacts-and-resources.html) informed the treatment of wetness and drafts as exposure factors.
- [Mathura Sahiwal study](https://www.mdpi.com/2076-2615/15/13/1830) and [ICAR buffalo guidance](https://buffalopedianew.cirb.res.in/health-management-2/) informed the age and species limitations and facility checks.
- Outdoor forecast data are from [Open-Meteo](https://open-meteo.com/). This prototype labels live, cached, simulated and unavailable weather independently.
- AI coding assistance used OpenAI Codex.
