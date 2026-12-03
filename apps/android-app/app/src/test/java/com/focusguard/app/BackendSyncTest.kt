package com.focusguard.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class BackendSyncTest {

    @Test
    fun mapsDomainTargetsToAndroidPackages() {
        assertEquals(
            setOf("com.google.android.youtube"),
            BackendMapper.mapTargetToPackages("WEBSITE", "https://www.youtube.com/watch?v=123")
        )
        assertEquals(
            setOf("com.instagram.android"),
            BackendMapper.mapTargetToPackages("DOMAIN", "instagram.com")
        )
        assertEquals(
            FocusLogic.SOCIAL_APPS,
            BackendMapper.mapTargetToPackages("CATEGORY", "SOCIAL")
        )
        assertEquals(
            setOf("com.zhiliaoapp.musically", "com.ss.android.ugc.trill"),
            BackendMapper.mapTargetToPackages("APP", "com.zhiliaoapp.musically") +
                BackendMapper.mapTargetToPackages("APP", "com.ss.android.ugc.trill")
        )
    }

    @Test
    fun parsesSyncedPoliciesAndAllowOverrides() {
        val json = """
            {
              "policyVersion": 7,
              "policies": [
                {
                  "name": "Block Video & Social",
                  "isEnabled": true,
                  "enforcementMode": "BLOCK",
                  "targets": [
                    {"targetType": "WEBSITE", "targetValue": "youtube.com"},
                    {"targetType": "CATEGORY", "targetValue": "SOCIAL"}
                  ]
                },
                {
                  "name": "Allow Discord for Study",
                  "isEnabled": true,
                  "enforcementMode": "ALLOW",
                  "targets": [
                    {"targetType": "DOMAIN", "targetValue": "discord.com"}
                  ]
                },
                {
                  "name": "Disabled Policy",
                  "isEnabled": false,
                  "enforcementMode": "BLOCK",
                  "targets": [
                    {"targetType": "DOMAIN", "targetValue": "netflix.com"}
                  ]
                }
              ]
            }
        """.trimIndent()

        val result = BackendMapper.parseSyncedPolicies(json)
        assertEquals(7, result.policyVersion)
        assertEquals(2, result.enabledPolicyCount)
        assertTrue("com.google.android.youtube" in result.blockedPackages)
        assertTrue("com.instagram.android" in result.blockedPackages)
        assertTrue("com.discord" !in result.blockedPackages)
        assertTrue("com.netflix.mediaclient" !in result.blockedPackages)
    }

    @Test
    fun parsesPendingCommands() {
        val json = """
            {
              "commands": [
                {
                  "commandId": "cmd-101",
                  "commandType": "LOCKDOWN_DEVICE",
                  "payload": {"reason": "Exam Hall Focus Policy", "durationMinutes": 45}
                }
              ],
              "count": 1
            }
        """.trimIndent()

        val cmds = BackendMapper.parsePendingCommands(json)
        assertEquals(1, cmds.size)
        assertEquals("cmd-101", cmds[0].commandId)
        assertEquals("LOCKDOWN_DEVICE", cmds[0].commandType)
        assertEquals("Exam Hall Focus Policy", cmds[0].reason)
        assertEquals(45, cmds[0].durationMinutes)
    }

    @Test
    fun parsesTimedAndWebsiteServerPolicies() {
        val futureMs = System.currentTimeMillis() + 600_000L
        val pastMs = System.currentTimeMillis() - 60_000L
        val json = """
            {
              "policyVersion": 9,
              "policies": [
                {
                  "name": "Timed Web Block",
                  "isEnabled": true,
                  "enforcementMode": "BLOCK",
                  "expiresAtMs": $futureMs,
                  "targets": [
                    {"targetType": "WEBSITE", "targetValue": "reddit.com"}
                  ]
                },
                {
                  "name": "Indefinite Web Block",
                  "isEnabled": true,
                  "enforcementMode": "BLOCK",
                  "targets": [
                    {"targetType": "WEBSITE", "targetValue": "instagram.com"}
                  ]
                },
                {
                  "name": "Expired Timer",
                  "isEnabled": true,
                  "enforcementMode": "BLOCK",
                  "expiresAtMs": $pastMs,
                  "targets": [
                    {"targetType": "WEBSITE", "targetValue": "wikipedia.org"}
                  ]
                }
              ]
            }
        """.trimIndent()
        val parsed = BackendMapper.parseSyncedPolicies(json)
        assertTrue("web:reddit.com" in parsed.timedBlocks)
        assertTrue("instagram.com" in parsed.blockedWebsites)
        assertTrue("wikipedia.org" !in parsed.blockedWebsites)
    }

    @Test
    fun normalizesPrimaryLanAndHttpsRemoteUrlsCleanly() {
        assertEquals(
            "http://192.168.1.50:3001/api/v1",
            FocusBackendClient.normalizeBaseUrl("192.168.1.50")
        )
        assertEquals(
            "http://10.29.36.114:3001/api/v1",
            FocusBackendClient.normalizeBaseUrl("http://10.29.36.114:3001/api/v1")
        )
        assertEquals(
            "https://focusguard-relay.trycloudflare.com/api/v1",
            FocusBackendClient.normalizeBaseUrl("https://focusguard-relay.trycloudflare.com")
        )
        assertEquals(
            "https://my-mac.tail1234.ts.net/api/v1",
            FocusBackendClient.normalizeBaseUrl("https://my-mac.tail1234.ts.net/api/v1/")
        )
    }

    @Test
    fun parsesDailyQuotaPoliciesAndMatchesAppLabels() {
        val json = """
            {
              "policyVersion": 12,
              "policies": [
                {
                  "name": "YouTube 5m Cap",
                  "isEnabled": true,
                  "enforcementMode": "BLOCK",
                  "limitSeconds": 300,
                  "targets": [
                    {"targetType": "APP", "targetValue": "com.google.android.youtube"}
                  ]
                },
                {
                  "name": "Contacts 5m Cap",
                  "isEnabled": true,
                  "enforcementMode": "BLOCK",
                  "limitSeconds": 300,
                  "targets": [
                    {"targetType": "APP", "targetValue": "Contacts"}
                  ]
                },
                {
                  "name": "Instagram Web 5m Cap",
                  "isEnabled": true,
                  "enforcementMode": "BLOCK",
                  "limitSeconds": 300,
                  "targets": [
                    {"targetType": "WEBSITE", "targetValue": "instagram.com"}
                  ]
                }
              ]
            }
        """.trimIndent()
        val installed = listOf("Contacts" to "com.google.android.contacts")
        val parsed = BackendMapper.parseSyncedPolicies(json, installed)
        assertEquals(300, parsed.appDailyLimitsSeconds["com.google.android.youtube"])
        assertEquals(300, parsed.appDailyLimitsSeconds["com.google.android.contacts"])
        assertEquals(300, parsed.websiteDailyLimitsSeconds["instagram.com"])
        assertTrue("com.google.android.youtube" !in parsed.blockedPackages)
        assertTrue("instagram.com" !in parsed.blockedWebsites)
    }
}
