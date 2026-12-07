package com.theftlock.app

import android.os.Bundle
import androidx.appcompat.app.AppCompatActivity

/**
 * Entry point. Will host the enrollment screen (enter code / scan QR) and,
 * once enrolled, a status screen showing that protection is active.
 */
class MainActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
    }
}
