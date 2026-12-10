use std::io::{self, Read};

use secrecy::{ExposeSecret, Secret, SecretVec};
use serde::{Deserialize, Serialize};
use zcash_keys::encoding::decode_payment_address;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EncryptInput {
    #[serde(default)]
    operation: Option<String>,
    #[serde(default)]
    encrypt_response_to_address: String,
    #[serde(default)]
    plaintext_hex: String,
    #[serde(default)]
    seed_hex: String,
    #[serde(default)]
    incoming_viewing_key_hex: String,
    #[serde(default)]
    ephemeral_public_key_hex: String,
    #[serde(default)]
    encrypted_data_hex: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EncryptOutput {
    encrypted_data_hex: String,
    ephemeral_public_key_hex: String,
}

fn main() {
    if let Err(error) = run() {
        eprintln!("{error}");
        std::process::exit(1);
    }
}

fn run() -> Result<(), String> {
    let mut stdin = String::new();
    io::stdin().take(1_048_577)
        .read_to_string(&mut stdin)
        .map_err(|_| "failed to read stdin".to_string())?;
    if stdin.len() > 1_048_576 { return Err("input is too large".into()); }

    let input: EncryptInput =
        serde_json::from_str(&stdin).map_err(|_| "failed to parse input JSON".to_string())?;
    match input.operation.as_deref().unwrap_or("encrypt") {
        "derive" => {
            let seed = SecretVec::new(decode_32(&input.seed_hex)?.to_vec());
            let keys = verus_zfunc::z_getencryptionaddress(Some(&seed), None, Some(0), 0, None, None, false)
                .map_err(|_| "recipient derivation failed".to_string())?;
            // Raw little-endian IVK bytes, private to this local subprocess/session.
            println!("{}", serde_json::json!({"address": keys.address, "incomingViewingKeyHex": hex::encode(keys.ivk_bytes.expose_secret())}));
            return Ok(());
        }
        "decrypt" => {
            let ivk = Secret::new(decode_32(&input.incoming_viewing_key_hex)?);
            let epk = decode_32(&input.ephemeral_public_key_hex)?;
            let ciphertext = SecretVec::new(hex::decode(&input.encrypted_data_hex).map_err(|_| "invalid ciphertext".to_string())?);
            let plaintext = verus_zfunc::decrypt_data(Some(&ivk), Some(&epk), &ciphertext, None)
                .map_err(|_| "response decryption failed".to_string())?;
            println!("{}", serde_json::json!({"plaintextHex": hex::encode(plaintext.expose_secret())}));
            return Ok(());
        }
        "encrypt" => {},
        _ => return Err("unknown operation".into()),
    }
    let plaintext =
        hex::decode(&input.plaintext_hex).map_err(|_| "plaintextHex must be hex".to_string())?;
    let address = decode_verus_sapling_address(&input.encrypt_response_to_address)?;
    let payload = verus_zfunc::encrypt_data(&address, &SecretVec::new(plaintext), false)
        .map_err(|_| "response encryption failed".to_string())?;

    let output = EncryptOutput {
        encrypted_data_hex: hex::encode(payload.encrypted_data),
        ephemeral_public_key_hex: hex::encode(payload.ephemeral_public_key),
    };
    println!(
        "{}",
        serde_json::to_string(&output).map_err(|_| "failed to encode output JSON".to_string())?
    );
    Ok(())
}

fn decode_32(value: &str) -> Result<[u8; 32], String> {
    hex::decode(value).map_err(|_| "invalid 32-byte input".to_string())?
        .try_into().map_err(|_| "invalid 32-byte input".to_string())
}

fn decode_verus_sapling_address(
    address: &str,
) -> Result<sapling::PaymentAddress, String> {
    decode_payment_address("zs", address)
        .map_err(|_| "encryptResponseToAddress is not a Verus Sapling address".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use secrecy::{ExposeSecret, Secret};

    #[test]
    fn encrypts_payload_decryptable_by_matching_ivk() {
        let seed = SecretVec::new(vec![7u8; 32]);
        let keys = verus_zfunc::z_getencryptionaddress(
            Some(&seed),
            None,
            Some(0),
            0,
            None,
            None,
            false,
        )
        .expect("derive test address");
        let address = decode_verus_sapling_address(&keys.address).expect("decode address");
        let plaintext = SecretVec::new(b"roundtrip payload".to_vec());
        let encrypted = verus_zfunc::encrypt_data(&address, &plaintext, false).expect("encrypt");
        let ivk = Secret::new(*keys.ivk_bytes.expose_secret());
        let decrypted = verus_zfunc::decrypt_data(
            Some(&ivk),
            Some(&encrypted.ephemeral_public_key),
            &SecretVec::new(encrypted.encrypted_data),
            None,
        )
        .expect("decrypt");

        assert_eq!(decrypted.expose_secret().as_slice(), b"roundtrip payload");
    }
}
