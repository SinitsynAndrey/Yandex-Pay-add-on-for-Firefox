# Mozilla Add-ons Listing

## Name

Yandex Pay History CSV Export

## Summary

An independent Firefox extension that exports your Yandex Pay Card transaction history to a local CSV file.

## Description

Open your transaction history in the Yandex Pay web dashboard, select Pay Card and the date range you want, then click the extension button. Firefox saves a CSV file with the date, amount, currency, transaction name, category, direction, status, and hashed transaction ID.

Sign in to Yandex Pay as usual before exporting. The extension requests your transaction history from `bank.yandex.ru` using your current Firefox session. Firefox includes the session credentials in requests to the bank's own website. The CSV is generated on your device and stays there. The extension runs without telemetry.

This extension is developed independently of Yandex. It relies on an internal interface used by the web dashboard. Changes to that interface may require an extension update. It supports desktop Firefox 142 and later.

## Version 0.2.0 Release Notes

Transaction data is processed in your current Firefox session. The extension starts the CSV download through Firefox's download manager. The `id` column contains a SHA-256 hash of the transaction ID.
