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
}
