import http from 'k6/http';
import { check, group, sleep } from 'k6';
import { Trend, Rate, Counter } from 'k6/metrics';
import { SharedArray } from 'k6/data';

export const options = {
  stages: [
    { duration: '30s', target: 25 },
    { duration: '2m', target: 50 },
    { duration: '1m', target: 100 },
    { duration: '1m', target: 50 },
    { duration: '30s', target: 0 },
  ],
  thresholds: {
    http_req_duration: ['p(95)<600'],
    http_req_failed: ['rate<0.05'],
    micro_errors: ['rate<0.05'],
  },
  summaryTrendStats: ['avg', 'min', 'p(95)', 'max'],
};

const BASE_URL = __ENV.BASE_URL || 'http://localhost';
const USER_SLEEP = Number(__ENV.USER_SLEEP || 1);

const loginTrend = new Trend('micro_login_duration');
const friendsTrend = new Trend('micro_friends_duration');
const messageTrend = new Trend('micro_message_duration');
const fetchTrend = new Trend('micro_fetch_duration');
const errorRate = new Rate('micro_errors');
const flowCounter = new Counter('micro_chat_flow');

const users = new SharedArray('load-test-users', () => {
  const data = open('../data/users.csv')
    .split('\n')
    .map((row) => row.trim())
    .filter((row) => row && !row.startsWith('#'));
  const header = data.shift();
  if (!header) {
    throw new Error('users.csv must contain at least one row');
  }
  const cols = header.split(',');
  const usernameIdx = cols.indexOf('username');
  const passwordIdx = cols.indexOf('password');
  const targetIdx = cols.indexOf('target');
  return data.map((row) => {
    const cells = row.split(',');
    return {
      username: cells[usernameIdx] ? cells[usernameIdx].trim() : undefined,
      password: cells[passwordIdx] ? cells[passwordIdx].trim() : undefined,
      target: cells[targetIdx] ? cells[targetIdx].trim() : undefined,
    };
  }).filter((user) => user.username && user.password);
});

function pickUser(vu) {
  return users[vu % users.length];
}

export default function () {
  const user = pickUser(__VU);
  if (!user) {
    throw new Error('No test users loaded');
  }

  group('microservice-chat-flow', () => {
    const loginRes = http.post(
      `${BASE_URL}/api/auth/login`,
      JSON.stringify({ username: user.username, password: user.password }),
      { headers: { 'Content-Type': 'application/json' } }
    );
    loginTrend.add(loginRes.timings.duration);
    const loginOk = check(loginRes, {
      'login status 200': (res) => res.status === 200,
      'login success flag': (res) => res.json('status') === true,
    });
    if (!loginOk) {
      errorRate.add(1);
      return;
    }

    const userData = loginRes.json('user');
    const userId = userData && userData._id;
    if (!userId) {
      errorRate.add(1);
      return;
    }

    const friendsRes = http.get(`${BASE_URL}/api/auth/allusers/${userId}`);
    friendsTrend.add(friendsRes.timings.duration);
    const friendsOk = check(friendsRes, {
      'friends status 200': (res) => res.status === 200,
      'friends body array': (res) => Array.isArray(res.json()),
    });
    if (!friendsOk) {
      errorRate.add(1);
      return;
    }

    const friends = friendsRes.json();
    if (!friends.length) {
      errorRate.add(1);
      return;
    }
    const preferred = user.target && friends.find((f) => f.username === user.target);
    const recipient = preferred || friends[0];

    const messageRes = http.post(
      `${BASE_URL}/api/messages/addmsg`,
      JSON.stringify({ from: userId, to: recipient._id, message: `k6 message ${Date.now()}` }),
      { headers: { 'Content-Type': 'application/json' } }
    );
    messageTrend.add(messageRes.timings.duration);
    const sendOk = check(messageRes, {
      'message send 200': (res) => res.status === 200,
      'message ack ok': (res) => res.json('msg') === 'Message added successfully.',
    });
    if (!sendOk) {
      errorRate.add(1);
      return;
    }

    const fetchRes = http.post(
      `${BASE_URL}/api/messages/getmsg`,
      JSON.stringify({ from: userId, to: recipient._id, limit: 5 }),
      { headers: { 'Content-Type': 'application/json' } }
    );
    fetchTrend.add(fetchRes.timings.duration);
    const fetchOk = check(fetchRes, {
      'fetch status 200': (res) => res.status === 200,
      'fetch body array': (res) => Array.isArray(res.json()),
    });
    if (!fetchOk) {
      errorRate.add(1);
      return;
    }

    flowCounter.add(1);
  });

  sleep(USER_SLEEP);
}
