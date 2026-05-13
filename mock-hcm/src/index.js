const express = require('express');
const axios = require('axios');

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 4000;
const MICROSERVICE_URL = process.env.TIMEOFF_MICROSERVICE_URL || 'http://timeoff-microservice:3000';

// Artificial latency
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

// 1. Receives approved requests from ExampleHR
app.post('/hcm/time-off', async (req, res) => {
    // Simulate 500ms - 1500ms latency
    await sleep(Math.random() * 1000 + 500); 

    const { employeeId, locationId, days } = req.body;
    
    if (!employeeId || !locationId || days == null) {
        return res.status(400).json({ error: "Missing required fields" });
    }

    // Specific edge case for testing: Location Z always fails
    if (locationId === 'LOC_Z') {
        return res.status(400).json({ status: 'REJECTED', reason: 'Invalid dimension or location rules' });
    }

    // Randomly succeed (80%) or fail (20%)
    const isSuccess = Math.random() > 0.2;
    
    if (isSuccess) {
        return res.status(200).json({ status: 'APPROVED', hcmReference: `HCM-${Date.now()}` });
    } else {
        return res.status(400).json({ status: 'REJECTED', reason: 'Insufficient balances or constraints in HCM' });
    }
});

// 2. Trigger real-time push from HCM to ExampleHR
app.post('/hcm/webhook/trigger-update', async (req, res) => {
    const { employeeId, locationId, newAvailableBalance } = req.body;
    
    if (!employeeId || !locationId || newAvailableBalance == null) {
        return res.status(400).json({ error: "Missing required payload fields to trigger webhook" });
    }

    const webhookPayload = {
        employeeId,
        locationId,
        newAvailableBalance,
        timestamp: new Date().toISOString(),
        idempotencyKey: `WEBHOOK-${Date.now()}`
    };

    try {
        // Fire-and-forget webhook
        axios.post(`${MICROSERVICE_URL}/api/internal/hcm/webhook/realtime`, webhookPayload)
             .catch(err => console.error("Failed to send webhook to microservice", err.message));
        
        return res.status(202).json({ message: 'Webhook triggered to ExampleHR microservice', payload: webhookPayload });
    } catch (err) {
        return res.status(500).json({ error: "Failed to process trigger" });
    }
});

// 3. Trigger sending the full nightly batch corpus
app.post('/hcm/batch/trigger', async (req, res) => {
    const mockCorpus = [
        { employeeId: 'EMP_A', locationId: 'LOC_X', balance: 15.0 },
        { employeeId: 'EMP_B', locationId: 'LOC_Y', balance: 0.0 },
        { employeeId: 'EMP_C', locationId: 'LOC_Z', balance: 10.0 },
        { employeeId: 'EMP_D', locationId: 'LOC_X', balance: 1.0 }
    ];

    try {
        axios.post(`${MICROSERVICE_URL}/api/internal/hcm/batch-sync`, mockCorpus)
             .catch(err => console.error("Failed to send batch to microservice", err.message));

        return res.status(202).json({ message: 'Batch sync triggered to ExampleHR microservice', payload: mockCorpus });
    } catch (err) {
        return res.status(500).json({ error: "Failed to process batch trigger" });
    }
});

app.listen(PORT, () => {
    console.log(`Mock HCM Server running on port ${PORT}`);
});
