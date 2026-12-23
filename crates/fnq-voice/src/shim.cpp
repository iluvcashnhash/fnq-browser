// A few plain functions over the engine, so that its large structs stay on the C++ side.
#include "qwen.h"

extern "C" {
typedef bool (*fnq_sound)(const float * samples, int count, void * user);

qt_context * fnq_open(const char * talker, const char * codec, int width) {
    // The engine's log may quote the text, so nothing of it is kept.
    qt_log_set([](qt_log_level, const char *, void *) {}, nullptr);
    qt_init_params p;
    qt_init_default_params(&p);
    p.talker_path = talker;
    p.codec_path  = codec;
    p.max_batch   = width;
    return qt_init(&p);
}

void fnq_close(qt_context * q) { qt_free(q); }

// Returns 0 when everything was said, also when `sound` ended it by returning false.
int fnq_say(qt_context * q, const char * text, const char * lang, const char * voice, bool calm, int frames, fnq_sound sound, void * user) {
    qt_tts_params p;
    qt_tts_default_params(&p);
    p.text               = text;
    p.lang               = lang;
    p.speaker            = voice;
    p.max_new_tokens     = frames;
    if (calm) {
        // Measured over 10 sentences, three times: the pace differs by 3 to 10 percent instead of 12 to 13.
        p.instruct              = "Speak in a calm, even narrator voice at a steady, natural pace.";
        p.temperature           = 0.6f;
        p.subtalker_temperature = 0.6f;
    }
    p.on_chunk           = sound;
    p.on_chunk_user_data = user;
    qt_audio out = { nullptr, 0, 0, 0 };
    const qt_status s = qt_synthesize(q, &p, &out);
    qt_audio_free(&out);
    return s == QT_STATUS_OK || s == QT_STATUS_CANCELLED ? 0 : (int) s;
}
}
