# MOZA SDK

`MOZA_SDK.dll` goes here. It is MOZA's file and this project does not ship it.

The bridge downloads it from MOZA on first run (`sdk_fetch.py`): MOZA's free SDK zip, from which it keeps only
`x64-release/bin/MOZA_SDK.dll`, checked against the exact file the bridge was tested with (SDK 1.0.0.6).

To do it by hand: download https://image.mozaracing.com/as23repository/MOZA_SDK_1.0.0.6_en.zip and copy
`MOZA_SDK_1.0.0.6/MOZA_SDK/x64-release/bin/MOZA_SDK.dll` into this folder.
