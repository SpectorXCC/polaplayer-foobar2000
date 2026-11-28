#pragma once

#include <windows.h>
#include <wincodec.h>
#include <wrl/client.h>

#include <algorithm>
#include <cstdint>
#include <filesystem>
#include <memory>
#include <type_traits>
#include <utility>

namespace pola::taskbar_cover {

struct DeleteBitmap {
    void operator()(HBITMAP bitmap) const { DeleteObject(bitmap); }
};

using Bitmap = std::unique_ptr<std::remove_pointer_t<HBITMAP>, DeleteBitmap>;
using Microsoft::WRL::ComPtr;

constexpr UINT coverEdge = 512;

struct Dib {
    Bitmap bitmap;
    BYTE* pixels = nullptr;
    UINT width = 0, height = 0;
    explicit operator bool() const { return bitmap != nullptr; }
};

inline std::pair<UINT, UINT> fit(UINT width, UINT height, UINT maxWidth, UINT maxHeight) {
    if (std::uint64_t(width) * maxHeight <= std::uint64_t(height) * maxWidth) {
        return {std::max(1u, static_cast<UINT>(std::uint64_t(width) * maxHeight / height)), maxHeight};
    }
    return {maxWidth, std::max(1u, static_cast<UINT>(std::uint64_t(height) * maxWidth / width))};
}

inline Dib copyPixels(IWICBitmapSource* source, UINT width, UINT height) {
    BITMAPINFO info{};
    info.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
    info.bmiHeader.biWidth = static_cast<LONG>(width);
    info.bmiHeader.biHeight = -static_cast<LONG>(height);
    info.bmiHeader.biPlanes = 1;
    info.bmiHeader.biBitCount = 32;
    info.bmiHeader.biCompression = BI_RGB;
    void* pixels = nullptr;
    Bitmap bitmap(CreateDIBSection(nullptr, &info, DIB_RGB_COLORS, &pixels, nullptr, 0));
    if (!bitmap || !pixels || FAILED(source->CopyPixels(nullptr, width * 4, width * height * 4,
        static_cast<BYTE*>(pixels)))) return {};
    return {std::move(bitmap), static_cast<BYTE*>(pixels), width, height};
}

inline Dib decodeCover(const std::filesystem::path& path) {
    if (path.empty()) return {};
    ComPtr<IWICImagingFactory> factory;
    if (FAILED(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&factory)))) return {};
    ComPtr<IWICBitmapDecoder> decoder;
    if (FAILED(factory->CreateDecoderFromFilename(path.c_str(), nullptr, GENERIC_READ,
        WICDecodeMetadataCacheOnDemand, &decoder))) return {};
    ComPtr<IWICBitmapFrameDecode> frame;
    if (FAILED(decoder->GetFrame(0, &frame))) return {};
    UINT width = 0, height = 0;
    if (FAILED(frame->GetSize(&width, &height)) || !width || !height
        || std::uint64_t(width) * height > 64ull * 1024 * 1024) return {};

    ComPtr<IWICFormatConverter> converter;
    if (FAILED(factory->CreateFormatConverter(&converter)) ||
        FAILED(converter->Initialize(frame.Get(), GUID_WICPixelFormat32bppPBGRA,
            WICBitmapDitherTypeNone, nullptr, 0.0, WICBitmapPaletteTypeCustom))) return {};
    if (std::max(width, height) <= coverEdge) return copyPixels(converter.Get(), width, height);

    const auto [scaledWidth, scaledHeight] = fit(width, height, coverEdge, coverEdge);
    ComPtr<IWICBitmapScaler> scaler;
    if (FAILED(factory->CreateBitmapScaler(&scaler)) ||
        FAILED(scaler->Initialize(converter.Get(), scaledWidth, scaledHeight, WICBitmapInterpolationModeFant))) return {};
    return copyPixels(scaler.Get(), scaledWidth, scaledHeight);
}

inline Bitmap thumbnail(const Dib& cover, UINT maxWidth, UINT maxHeight) {
    if (!cover || !maxWidth || !maxHeight) return {};
    const auto [width, height] = fit(cover.width, cover.height,
        std::min(maxWidth, coverEdge), std::min(maxHeight, coverEdge));
    ComPtr<IWICImagingFactory> factory;
    if (FAILED(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&factory)))) return {};
    ComPtr<IWICBitmap> bitmap;
    if (FAILED(factory->CreateBitmapFromMemory(cover.width, cover.height, GUID_WICPixelFormat32bppPBGRA,
        cover.width * 4, cover.width * cover.height * 4, cover.pixels, &bitmap))) return {};
    ComPtr<IWICBitmapScaler> scaler;
    const auto interpolation = width < cover.width ? WICBitmapInterpolationModeFant : WICBitmapInterpolationModeLinear;
    if (FAILED(factory->CreateBitmapScaler(&scaler)) ||
        FAILED(scaler->Initialize(bitmap.Get(), width, height, interpolation))) return {};

    // The bitmap itself fits the artwork, with no padding around it.
    return std::move(copyPixels(scaler.Get(), width, height).bitmap);
}

} // namespace pola::taskbar_cover
